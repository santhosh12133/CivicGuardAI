const { validationResult } = require('express-validator');
const { Op, QueryTypes, literal } = require('sequelize');
const { getDistance } = require('geolib');
const { CityRecord, Issue, IssueUpdate, RepairAnswer, RepairCheck, User, sequelize } = require('../models');
const { withUpload } = require('../middleware/upload');
const { PHOTO_NOT_PROCESSED, storeUpload } = require('../services/uploads');
const { issueDetail, serializeCheck, supportedAmong } = require('../services/issueDetail');
const { notifyFollowers, notifyNotFixed } = require('../services/notifications');
const repairs = require('../services/repairs');
const { draftNotice } = require('../services/drafts');
const { compareLater, compareStored } = require('../services/comparisons');
const { urgencyLater } = require('../services/urgency');
const helper = require('../services/helper');
const audit = require('../services/audit');

// Answers the request itself and returns true when something is wrong.
const invalid = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return false;
  res.status(400).json({ errors: errors.array() });
  return true;
};
const issueTarget = (issue) => ({ type: 'issue', id: issue.id, label: issue.title });
const today = () => repairs.isoDate(Date.now());

// ---------------------------------------------------------------- the list of visits

const STATES = {
  due: { where: () => ({ result: null, due_on: { [Op.lte]: today() } }) },
  upcoming: { where: () => ({ result: null, due_on: { [Op.gt]: today() } }) },
  done: { where: () => ({ result: { [Op.ne]: null } }) },
};
// Someone who says it is broken comes before a routine visit.
const DUE_ORDER = [[literal(`("RepairCheck"."kind" = 'resident')`), 'DESC'], ['due_on', 'ASC'], ['id', 'ASC']];
const DONE_ORDER = [['checked_at', 'DESC'], ['id', 'DESC']];

// GET /api/repair-checks?state=due|upcoming|done&category=pothole&limit=20&offset=0
const listChecks = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const state = req.query.state || 'due';
    const { rows, count } = await RepairCheck.findAndCountAll({
      where: STATES[state].where(),
      include: [
        { model: Issue, as: 'issue', required: true, where: req.query.category ? { category: req.query.category } : {} },
        { model: User, as: 'checker', attributes: ['id', 'name'] },
      ],
      order: state === 'done' ? DONE_ORDER : DUE_ORDER,
      limit: Number(req.query.limit || 20),
      offset: Number(req.query.offset || 0),
    });
    const earlier = await repairs.countEarlierReports([...new Set(rows.map((row) => row.issue_id))]);
    res.set('X-Total-Count', String(count));
    return res.json(
      rows.map((row) => ({
        ...serializeCheck(row),
        earlier_reports: earlier.get(row.issue_id) || 0,
        issue: {
          id: row.issue.id,
          title: row.issue.title,
          category: row.issue.category,
          status: row.issue.status,
          address: row.issue.address,
          latitude: Number(row.issue.latitude),
          longitude: Number(row.issue.longitude),
          photo_url: row.issue.photo_url,
          resolved_photo_url: row.issue.resolved_photo_url,
          resolved_at: row.issue.resolved_at,
          support_count: row.issue.support_count,
          responsible: repairs.responsibleFor(row.issue),
        },
      }))
    );
  } catch (error) {
    return next(error);
  }
};

// GET /api/repair-checks/counts: for the badge in the menu
const countChecks = async (req, res, next) => {
  try {
    const [due, upcoming] = await Promise.all(
      ['due', 'upcoming'].map((state) => RepairCheck.count({ where: STATES[state].where() }))
    );
    return res.json({ due, upcoming });
  } catch (error) {
    return next(error);
  }
};

// GET /api/repair-checks/parties: names used before, so that they are spelled the same way
const listParties = async (req, res, next) => {
  try {
    const rows = await sequelize.query(
      `SELECT responsible_type AS type, responsible_name AS name FROM issues
        WHERE responsible_name IS NOT NULL AND responsible_type IS NOT NULL
        GROUP BY 1, 2 ORDER BY COUNT(*) DESC, 2 LIMIT 200`,
      { type: QueryTypes.SELECT }
    );
    return res.json(rows);
  } catch (error) {
    return next(error);
  }
};

// POST /api/issues/:id/repair-checks { due_on, reason }: staff want another look, e.g. after heavy rain
const planVisit = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const { due_on: dueOn } = req.body;
    const reason = (req.body.reason || '').trim() || null;
    const planned = await sequelize.transaction(async (transaction) => {
      const issue = await Issue.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!issue) return { status: 404, message: 'Issue not found' };
      if (issue.status !== 'Resolved') return { status: 409, message: 'Only a resolved issue has a repair to check.' };
      await RepairCheck.destroy({ where: { issue_id: issue.id, kind: 'manual', result: null }, transaction });
      await repairs.planCheck({ issue, kind: 'manual', dueOn, reason, transaction });
      await audit.record(audit.ACTIONS.REPAIR_CHECK_PLANNED, {
        actorId: req.user.userId, target: issueTarget(issue), details: { due_on: dueOn, reason }, transaction,
      });
      return null;
    });
    if (planned) return res.status(planned.status).json({ message: planned.message });
    return res.status(201).json(await issueDetail(req.params.id, req.user));
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- recording a visit

// The real number of days: a "30-day check" may be made on day 62.
const visitText = (repairedAt, failed) => {
  const days = repairedAt ? repairs.daysBetween(repairedAt, Date.now()) : null;
  const when = { null: '', 0: ' on the day of the repair', 1: ' 1 day after the repair' }[days] ?? ` ${days} days after the repair`;
  return `Checked${when}: ${failed ? 'the damage is back' : 'the repair is holding'}.`;
};

/**
 * POST /api/repair-checks/:id/result { result, note, latitude, longitude, image }
 *
 * "failed" opens the issue again, so that it stays open until a repair holds.
 * What was seen is shown to the public in the timeline, with the photo.
 */
const recordVisit = withUpload(async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const { result } = req.body;
    const note = (req.body.note || '').trim();
    const seen = result === 'failed' || result === 'holding';
    if (seen && !req.file) {
      return res.status(400).json({ message: 'Add a photo of the place as it is now.' });
    }

    // Before the photo is processed; checked again below under a lock.
    const check = await RepairCheck.findByPk(req.params.id, { include: [{ model: Issue, as: 'issue' }] });
    if (!check) return res.status(404).json({ message: 'This check no longer exists. The issue may have been reopened.' });
    if (check.result) return res.status(409).json({ message: 'Someone has already recorded this check.' });

    let photoUrl = null;
    if (req.file) {
      const stored = await storeUpload(req);
      if (!stored) return res.status(400).json({ message: PHOTO_NOT_PROCESSED });
      photoUrl = stored.url;
    }
    const position = req.body.latitude !== undefined && req.body.longitude !== undefined;
    const distance = position
      ? getDistance(
          { latitude: Number(check.issue.latitude), longitude: Number(check.issue.longitude) },
          { latitude: Number(req.body.latitude), longitude: Number(req.body.longitude) }
        )
      : null;

    const actorId = req.user.userId;
    // The finished repair, or the damage as it was reported: what the new photo is compared with.
    const olderUrl = check.issue.resolved_photo_url || check.issue.photo_url;
    const problem = await sequelize.transaction(async (transaction) => {
      const issue = await Issue.findByPk(check.issue_id, { transaction, lock: transaction.LOCK.UPDATE });
      const current = issue && (await RepairCheck.findByPk(check.id, { transaction }));
      if (current?.result) return { status: 409, message: 'Someone has already recorded this check.' };
      if (!current || issue.status !== 'Resolved') {
        return { status: 404, message: 'This check no longer exists. The issue may have been reopened.' };
      }

      await current.update(
        {
          result,
          note: note || null,
          photo_url: photoUrl,
          distance_m: distance,
          checked_by: actorId,
          checked_at: new Date(),
          responsible_type: issue.responsible_type,
          responsible_name: issue.responsible_name,
        },
        { transaction }
      );
      await audit.record(audit.ACTIONS.REPAIR_CHECKED, {
        actorId, target: issueTarget(issue), details: { kind: current.kind, result, distance_m: distance }, transaction,
      });
      if (!seen) return null;

      const failed = result === 'failed';
      const text = [visitText(current.repaired_at, failed), note].filter(Boolean).join(' ');
      if (failed) {
        await issue.update({ status: 'Open', resolved_at: null, resolved_photo_url: null }, { transaction });
        await repairs.stopWatching(issue, { transaction });
      } else {
        // Whoever said it was not fixed has been answered by this visit.
        await RepairCheck.destroy({ where: { issue_id: issue.id, kind: 'resident', result: null }, transaction });
      }
      await IssueUpdate.create(
        {
          issue_id: issue.id,
          user_id: actorId,
          from_status: failed ? 'Resolved' : null,
          to_status: failed ? 'Open' : null,
          note: text,
          photo_url: photoUrl,
        },
        { transaction }
      );
      await notifyFollowers(issue, { actorId, status: failed ? 'Open' : null, note: text, photo: photoUrl, transaction });
      return null;
    });
    if (problem) return res.status(problem.status).json({ message: problem.message });
    req.photoInUse = true;
    if (photoUrl && olderUrl) compareLater({ checkId: check.id, issueId: check.issue_id, olderUrl, newerUrl: photoUrl });
    await urgencyLater(check.issue_id);
    return res.json(await issueDetail(check.issue_id, req.user));
  } catch (error) {
    return next(error);
  }
});

// ---------------------------------------------------------------- residents

// POST /api/issues/:id/repair-answer { fixed }: "Is it really fixed?"
const answerRepair = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const { fixed } = req.body;
    const { userId } = req.user;
    const problem = await sequelize.transaction(async (transaction) => {
      const issue = await Issue.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!issue) return { status: 404, message: 'Issue not found' };
      const involved = issue.user_id === userId || (await supportedAmong([issue], req.user, { transaction })).has(issue.id);
      if (!involved) return { status: 403, message: 'Only people who reported or support this issue can answer.' };
      if (issue.status !== 'Resolved') return { status: 409, message: 'The city has not marked this report as fixed.' };

      const mine = { issue_id: issue.id, user_id: userId };
      const answer = await RepairAnswer.findOne({ where: mine, transaction });
      const news = !answer || answer.fixed !== fixed;
      if (answer) await answer.update({ fixed }, { transaction });
      else await RepairAnswer.create({ ...mine, fixed }, { transaction });

      const { not_fixed: notFixed } = await repairs.countAnswers(issue.id, { transaction });
      if (!notFixed) {
        await RepairCheck.destroy({ where: { issue_id: issue.id, kind: 'resident', result: null }, transaction });
      } else if (!fixed) {
        await repairs.planCheck({
          issue, kind: 'resident', dueOn: today(), reason: 'A resident says it is not fixed', transaction,
        });
        if (news) await notifyNotFixed(issue, { actorId: userId, transaction });
      }
      return null;
    });
    if (problem) return res.status(problem.status).json({ message: problem.message });
    return res.json({ my_repair_answer: fixed });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- the letter

// GET /api/issues/:id/notice: a draft for whoever has to act
const getNotice = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const issue = await Issue.findByPk(req.params.id);
    if (!issue) return res.status(404).json({ message: 'Issue not found' });
    // Only a visit that is still true: not one from before a later repair.
    const last = await RepairCheck.findOne({
      where: { issue_id: issue.id, result: ['failed', 'holding'] },
      order: [['checked_at', 'DESC']],
    });
    const failed = issue.status !== 'Resolved' && last?.result === 'failed' ? last : null;
    const record = await CityRecord.findOne({ where: { issue_id: issue.id } });
    return res.json(draftNotice(issue, { failed, record, supporters: issue.support_count, lang: req.query.lang || 'en' }));
  } catch (error) {
    return next(error);
  }
};

// POST /api/issues/:id/notice { kind, to, text, decision, reason }: records that it was sent, or why
// the draft was rejected. CivicFix does not send it.
const recordNotice = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    const issue = await Issue.findByPk(req.params.id, { attributes: ['id', 'title'] });
    if (!issue) return res.status(404).json({ message: 'Issue not found' });
    const { kind, to, text } = req.body;
    const rejected = req.body.decision === 'rejected';
    const reason = (req.body.reason || '').trim();
    if (rejected && !reason) return res.status(400).json({ message: 'Say why the draft is rejected.' });
    await audit.record(rejected ? audit.ACTIONS.NOTICE_REJECTED : audit.ACTIONS.NOTICE_SENT, {
      actorId: req.user.userId, target: issueTarget(issue), details: { kind, to: to.trim(), ...(rejected ? { reason } : { text, ...(reason && { reason }) }) },
    });
    return res.status(201).json({ message: rejected ? 'Recorded as rejected.' : 'Recorded as sent.' });
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- two photos of one place

// POST /api/issues/compare-photos { older, newer }: photo URLs of this server
const comparePhotos = async (req, res, next) => {
  try {
    if (invalid(req, res)) return undefined;
    if (!helper.isSetUp()) return res.status(503).json({ message: 'Comparing photos is not set up on this server.' });
    const comparison = await compareStored(req.body.older, req.body.newer);
    if (!comparison) return res.status(404).json({ message: 'One of the photos is not stored here.' });
    return res.json(comparison);
  } catch (error) {
    if (error instanceof helper.HelperError) return res.status(503).json({ message: 'The photos could not be compared right now. Please look at them yourself.' });
    return next(error);
  }
};

module.exports = { comparePhotos, STATES, listChecks, countChecks, listParties, planVisit, recordVisit, answerRepair, getNotice, recordNotice };
