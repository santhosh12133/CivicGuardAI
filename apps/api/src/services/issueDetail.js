const { Issue, IssueSupport, RepairAnswer, RepairCheck, User } = require('../models');
const { isStaff, detailIncludes, detailOrder, serializeIssue } = require('../utils/serializeIssue');
const { findPossibleDuplicates } = require('./duplicates');
const { countAnswers, findEarlierRepairs } = require('./repairs');
const { handoversOf } = require('./handovers');
const { worksNear } = require('./contractors');
const { suggestedPriority } = require('./urgency');

// Which of these issues the viewer said "I see this too" about.
const supportedAmong = async (issues, viewer, { transaction } = {}) => {
  if (!viewer || !issues.length) return new Set();
  const rows = await IssueSupport.findAll({
    where: { user_id: viewer.userId, issue_id: issues.map((issue) => issue.id) },
    attributes: ['issue_id'],
    raw: true,
    transaction,
  });
  return new Set(rows.map((row) => row.issue_id));
};

const serializeCheck = (check) => ({
  id: check.id,
  kind: check.kind,
  due_on: check.due_on,
  reason: check.reason,
  result: check.result,
  note: check.note,
  photo_url: check.photo_url,
  distance_m: check.distance_m,
  repaired_at: check.repaired_at,
  checked_at: check.checked_at,
  checked_by: check.checker ? { id: check.checker.id, name: check.checker.name } : null,
  comparison: check.comparison || null,
});

/** Visits to an issue's repairs: the ones to come first, then the latest. */
const checksOf = async (issueId) => {
  const checks = await RepairCheck.findAll({
    where: { issue_id: issueId },
    include: [{ model: User, as: 'checker', attributes: ['id', 'name'] }],
    order: [['checked_at', 'DESC NULLS FIRST'], ['due_on', 'ASC'], ['id', 'ASC']],
  });
  return checks.map(serializeCheck);
};

/**
 * Shapes an issue for the person asking. The people who reported or support a
 * repaired issue can say whether it is really fixed. Staff also get reports
 * that may describe the same problem, and the history of the repair.
 */
const issueDetail = async (id, viewer) => {
  const issue = await Issue.findByPk(id, { include: detailIncludes, order: detailOrder });
  if (!issue) return null;
  const detail = serializeIssue(issue, viewer, await supportedAmong([issue], viewer));
  detail.can_confirm_repair = issue.status === 'Resolved' && Boolean(detail.is_mine || detail.supported_by_me);
  if (detail.can_confirm_repair) {
    const answer = await RepairAnswer.findOne({ where: { issue_id: id, user_id: viewer.userId } });
    detail.my_repair_answer = answer ? answer.fixed : null;
  }
  if (isStaff(viewer)) {
    detail.suggested_priority = suggestedPriority(issue.urgency);
    [detail.possible_duplicates, detail.earlier_repairs, detail.repair_checks, detail.repair_answers, detail.handovers, detail.works] = await Promise.all([
      findPossibleDuplicates(issue),
      findEarlierRepairs(issue),
      checksOf(id),
      countAnswers(id),
      handoversOf({ issue_id: id }),
      worksNear({ latitude: issue.latitude, longitude: issue.longitude, category: issue.category }),
    ]);
  }
  return detail;
};

module.exports = { supportedAmong, serializeCheck, issueDetail };
