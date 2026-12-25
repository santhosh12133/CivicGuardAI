const { Op } = require('sequelize');
const { CityRecord, SiteVisit, Trial, TrialDay, TrialFault, TrialSite, User, sequelize } = require('../models');
const { withUpload } = require('../middleware/upload');
const { STAFF_ROLES } = require('../utils/serializeIssue');
const { startTrial, trialDetail } = require('../services/trials');
const { currentModel, highOf } = require('../services/risk');
const { recordSiteVisit } = require('../services/siteVisits');
const { urgencyLater } = require('../services/urgency');
const { seenOnSite, storePhoto } = require('./cityController');
const { isoDate } = require('../services/repairs');
const audit = require('../services/audit');
const { Refusal, handle } = require('../utils/requests');

const target = (trial) => ({ type: 'trial', id: trial.id, label: trial.name });
const text = (value) => (value || '').trim() || null;

const listTrials = handle(async (req, res) => {
  const trials = await Trial.findAll({ order: [['created_at', 'DESC']], limit: 50, attributes: { exclude: ['sealed'] } });
  return res.json(trials);
});
const getTrial = handle(async (req, res) => res.json(await trialDetail(req.params.id, req.user)));

const staffMember = async (id) => {
  if (!id) return null;
  const user = await User.findByPk(id, { attributes: ['id', 'role'] });
  if (!user || !STAFF_ROLES.includes(user.role)) throw new Refusal(400, 'Engineers must be staff members.');
  return user.id;
};

// POST /api/trials
const createTrial = handle(async (req, res) => {
  const { body } = req;
  // Looked up before the transaction, so that it never waits for a second connection.
  const engineerId = await staffMember(body.engineer_id);
  const secondEngineerId = await staffMember(body.second_engineer_id);
  const byRisk = highOf(await currentModel()) !== null;
  const trial = await sequelize.transaction(async (transaction) => {
    // Two people pressing the button at once must not draw the same places.
    await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('civicfix-trial'))", { transaction });
    const created = await startTrial({
      name: body.name.trim(), wards: body.wards || [], category: body.category || null, startsOn: body.starts_on || isoDate(Date.now()),
      workingDays: body.working_days ?? 10, ranked: body.ranked_sites ?? 30, random: body.random_sites ?? 30, second: body.second_sites ?? 12,
      engineerId, secondEngineerId, byRisk, userId: req.user.userId, transaction,
    });
    await audit.record(audit.ACTIONS.TRIAL_STARTED, {
      actorId: req.user.userId, target: target(created), transaction,
      details: { seal: created.seal, ranked_sites: created.ranked_sites, random_sites: created.random_sites, ranked_by: created.ranked_by },
    });
    return created;
  });
  return res.status(201).json(await trialDetail(trial.id, req.user));
});

const running = async (id, transaction) => {
  const trial = await Trial.findByPk(id, { transaction, ...(transaction && { lock: transaction.LOCK.SHARE }) });
  if (!trial) throw new Refusal(404, 'Trial not found');
  if (trial.status !== 'running') throw new Refusal(409, 'This trial is finished. Its records can no longer be changed.');
  return trial;
};

// POST /api/trials/:id/sites/:number/visits
const visitSite = withUpload(handle(async (req, res) => {
  const seen = seenOnSite(req);
  if (seen.clientRef && (await SiteVisit.count({ where: { client_ref: seen.clientRef } }))) return res.json(await trialDetail(req.params.id, req.user));
  const trial = await running(req.params.id);
  const { userId } = req.user;
  // The second engineer only repeats; nobody fills in both answers for one place.
  const second = trial.second_engineer_id === userId;
  if (!second && trial.engineer_id && trial.engineer_id !== userId) throw new Refusal(403, 'Only the engineers of this trial can record its visits.');
  const site = await TrialSite.findOne({ where: { trial_id: trial.id, number: req.params.number }, include: [{ model: CityRecord, as: 'record' }] });
  if (!site || (second && !site.second)) throw new Refusal(404, 'This place is not on your list.');
  if (seen.result === 'damage' && seen.latitude === null && site.record.latitude === null) {
    throw new Refusal(400, 'The file has no position for this place. Add yours, so that the damage can be found again.');
  }
  const photoUrl = await storePhoto(req);
  let issueId = null;
  await sequelize.transaction(async (transaction) => {
    await running(trial.id, transaction);
    const record = await CityRecord.findByPk(site.record_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (await SiteVisit.count({ where: { trial_site_id: site.id, second }, transaction })) throw new Refusal(409, 'This visit is already recorded.');
    if (!second && !trial.engineer_id && (await SiteVisit.count({ where: { trial_site_id: site.id, visited_by: userId }, transaction }))) throw new Refusal(409, 'You have already visited this place.');
    ({ issueId } = await recordSiteVisit({ record, trialSiteId: site.id, second, seen, photoUrl, userId, transaction }));
    // Recording a visit is using CivicFix that day; a remark written by hand stays.
    await TrialDay.findOrCreate({ where: { trial_id: trial.id, day: isoDate(Date.now()) }, defaults: { used: true, written_by: userId }, transaction });
  });
  req.photoInUse = Boolean(photoUrl);
  if (issueId) await urgencyLater(issueId);
  return res.status(201).json(await trialDetail(trial.id, req.user));
}));

// PUT /api/trials/:id/days { day, used, note }
const writeDay = handle(async (req, res) => {
  const { day, used } = req.body;
  await sequelize.transaction(async (transaction) => {
    const trial = await running(req.params.id, transaction);
    if (day < trial.starts_on || day > isoDate(Date.now())) throw new Refusal(400, 'The day must be between the start of the trial and today.');
    const values = { used, note: text(req.body.note), written_by: req.user.userId };
    const existing = await TrialDay.findOne({ where: { trial_id: trial.id, day }, transaction });
    if (existing) await existing.update(values, { transaction });
    else await TrialDay.create({ trial_id: trial.id, day, ...values }, { transaction });
  });
  return res.json(await trialDetail(req.params.id, req.user));
});

// POST /api/trials/:id/faults { day, what, fixed, day_lost }
const writeFault = handle(async (req, res) => {
  await sequelize.transaction(async (transaction) => {
    const trial = await running(req.params.id, transaction);
    await TrialFault.create(
      { trial_id: trial.id, day: req.body.day, what: req.body.what.trim(), fixed: text(req.body.fixed), day_lost: Boolean(req.body.day_lost), written_by: req.user.userId },
      { transaction }
    );
  });
  return res.status(201).json(await trialDetail(req.params.id, req.user));
});
const updateFault = handle(async (req, res) => {
  await sequelize.transaction(async (transaction) => {
    const trial = await running(req.params.id, transaction);
    const [changed] = await TrialFault.update({ fixed: text(req.body.fixed), day_lost: Boolean(req.body.day_lost) }, { where: { id: req.params.faultId, trial_id: trial.id }, transaction });
    if (!changed) throw new Refusal(404, 'Fault not found');
  });
  return res.json(await trialDetail(req.params.id, req.user));
});

// POST /api/trials/:id/finish { reason }: opens the seal, for good
const finishTrial = handle(async (req, res) => {
  const reason = text(req.body?.reason);
  await sequelize.transaction(async (transaction) => {
    const trial = await Trial.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!trial) throw new Refusal(404, 'Trial not found');
    if (trial.status !== 'running') throw new Refusal(409, 'This trial is already finished.');
    const open = await TrialSite.count({
      where: { trial_id: trial.id, [Op.and]: sequelize.literal('NOT EXISTS (SELECT 1 FROM site_visits v WHERE v.trial_site_id = "TrialSite"."id" AND NOT v.second)') }, transaction,
    });
    // Stopping early is allowed, but not silently: it could hide a bad result.
    if (open && !reason) throw new Refusal(409, `${open} ${open === 1 ? 'place has' : 'places have'} not been visited. Say why the trial ends early.`);
    await trial.update({ status: 'finished', finished_at: new Date(), finish_reason: reason }, { transaction });
    await audit.record(audit.ACTIONS.TRIAL_FINISHED, { actorId: req.user.userId, target: target(trial), details: { not_visited: open, reason }, transaction });
  });
  return res.json(await trialDetail(req.params.id, req.user));
});

module.exports = { listTrials, getTrial, createTrial, visitSite, writeDay, writeFault, updateFault, finishTrial };
