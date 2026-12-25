const { Handover, Issue, IssueUpdate, sequelize } = require('../models');
const { withUpload } = require('../middleware/upload');
const { storePhoto } = require('./cityController');
const { issueDetail } = require('../services/issueDetail');
const { notifyFollowers } = require('../services/notifications');
const { urgencyLater } = require('../services/urgency');
const repairs = require('../services/repairs');
const audit = require('../services/audit');
const { Refusal, handle } = require('../utils/requests');

// An issue that belongs to another agency: who has it, under which number, and
// their confirmation. Until that comes, the issue stays open.

const issueTarget = (issue) => ({ type: 'issue', id: issue.id, label: issue.title });
const lockIssue = async (id, transaction) => {
  const issue = await Issue.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!issue) throw new Refusal(404, 'Issue not found');
  return issue;
};
const openHandover = async (issue, transaction) => {
  const handover = await Handover.findOne({ where: { issue_id: issue.id, outcome: null }, transaction });
  if (!handover) throw new Refusal(409, 'This issue is not with another agency.');
  return handover;
};
const words = (value) => (value || '').trim().replace(/\s+/g, ' ') || null;

// POST /api/issues/:id/handover { agency, reference, note, sent_on }
const handOver = handle(async (req, res) => {
  const actorId = req.user.userId;
  await sequelize.transaction(async (transaction) => {
    const issue = await lockIssue(req.params.id, transaction);
    if (issue.status === 'Resolved') throw new Refusal(409, 'This issue is resolved.');
    if (await Handover.count({ where: { issue_id: issue.id, outcome: null }, transaction })) throw new Refusal(409, 'Another agency already has this issue.');
    const agency = words(req.body.agency);
    const reference = words(req.body.reference);
    const sentOn = req.body.sent_on || repairs.isoDate(Date.now());
    if (sentOn > repairs.isoDate(Date.now())) throw new Refusal(400, 'The day it was sent can not be in the future.');
    await Handover.create({ issue_id: issue.id, agency, reference, sent_on: sentOn, note: words(req.body.note), created_by: actorId }, { transaction });
    const from = issue.status;
    await issue.update({ status: 'In Progress', responsible_type: 'agency', responsible_name: agency, liable_until: null }, { transaction });
    const note = `Passed to ${agency}${reference ? `, their number ${reference}` : ''}. It stays open until they confirm the repair with a photo.`;
    await IssueUpdate.create(
      { issue_id: issue.id, user_id: actorId, from_status: from === 'In Progress' ? null : from, to_status: from === 'In Progress' ? null : 'In Progress', note },
      { transaction }
    );
    await notifyFollowers(issue, { actorId, status: from === 'In Progress' ? null : 'In Progress', note, photo: null, transaction });
    await audit.record(audit.ACTIONS.HANDED_OVER, { actorId, target: issueTarget(issue), details: { agency, reference, sent_on: sentOn }, transaction });
  });
  return res.status(201).json(await issueDetail(req.params.id, req.user));
});

// PUT /api/issues/:id/handover { reference, note }: their number often comes later
const updateHandover = handle(async (req, res) => {
  await sequelize.transaction(async (transaction) => {
    const issue = await lockIssue(req.params.id, transaction);
    const handover = await openHandover(issue, transaction);
    const change = {};
    if (req.body.reference !== undefined) change.reference = words(req.body.reference);
    if (req.body.note !== undefined) change.note = words(req.body.note);
    await handover.update(change, { transaction });
    await audit.record(audit.ACTIONS.HANDOVER_UPDATED, { actorId: req.user.userId, target: issueTarget(issue), details: { agency: handover.agency, ...change }, transaction });
  });
  return res.json(await issueDetail(req.params.id, req.user));
});

// POST /api/issues/:id/handover/confirm { note, image }: the agency repaired it, and here is the photo
const confirmHandover = withUpload(handle(async (req, res) => {
  if (!req.file) throw new Refusal(400, 'Add the photo that shows the finished repair.');
  const actorId = req.user.userId;
  const photoUrl = await storePhoto(req);
  await sequelize.transaction(async (transaction) => {
    const issue = await lockIssue(req.params.id, transaction);
    const handover = await openHandover(issue, transaction);
    const said = words(req.body.note);
    await handover.update({ outcome: 'confirmed', outcome_note: said, photo_url: photoUrl, closed_by: actorId, closed_at: new Date() }, { transaction });
    const from = issue.status;
    await issue.update({ status: 'Resolved', resolved_at: new Date(), resolved_photo_url: photoUrl }, { transaction });
    await repairs.startWatching(issue, { transaction });
    const note = [`${handover.agency} confirmed the repair.`, said].filter(Boolean).join(' ');
    await IssueUpdate.create({ issue_id: issue.id, user_id: actorId, from_status: from, to_status: 'Resolved', note, photo_url: photoUrl }, { transaction });
    await notifyFollowers(issue, { actorId, status: 'Resolved', note, photo: photoUrl, transaction });
    await audit.record(audit.ACTIONS.HANDOVER_CONFIRMED, { actorId, target: issueTarget(issue), details: { agency: handover.agency, reference: handover.reference }, transaction });
  });
  req.photoInUse = true;
  await urgencyLater(req.params.id);
  return res.json(await issueDetail(req.params.id, req.user));
}));

// POST /api/issues/:id/handover/return { note }: the agency says that it is not theirs
const returnHandover = handle(async (req, res) => {
  await sequelize.transaction(async (transaction) => {
    const issue = await lockIssue(req.params.id, transaction);
    const handover = await openHandover(issue, transaction);
    const said = words(req.body.note);
    await handover.update({ outcome: 'returned', outcome_note: said, closed_by: req.user.userId, closed_at: new Date() }, { transaction });
    await issue.update({ responsible_type: null, responsible_name: null }, { transaction });
    await IssueUpdate.create({ issue_id: issue.id, user_id: req.user.userId, note: [`${handover.agency} sent it back.`, said].filter(Boolean).join(' ') }, { transaction });
    await audit.record(audit.ACTIONS.HANDOVER_RETURNED, { actorId: req.user.userId, target: issueTarget(issue), details: { agency: handover.agency, note: said }, transaction });
  });
  return res.json(await issueDetail(req.params.id, req.user));
});

module.exports = { handOver, updateHandover, confirmHandover, returnHandover };
