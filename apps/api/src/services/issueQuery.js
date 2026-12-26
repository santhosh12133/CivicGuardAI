const { Op, cast, col, literal, where: sqlWhere } = require('sequelize');
const { OVERDUE_AFTER_DAYS, isStaff } = require('../utils/serializeIssue');
const { today } = require('../utils/day');

// Turns the query string of the issue list, map, counts and export into one
// set of conditions, so that all of them always mean the same thing.

const MAX_PAGE = 100;
// Older apps ask for the whole list at once. They get the newest this many.
const MAX_UNPAGED = 1000;

// Unresolved and past the due date, or (without a due date) older than OVERDUE_AFTER_DAYS.
// Must match isOverdue() in utils/serializeIssue.js.
const overdueWhere = () => ({
  status: { [Op.ne]: 'Resolved' },
  [Op.or]: [
    { due_date: { [Op.lt]: today() } },
    {
      due_date: null,
      created_at: { [Op.lt]: new Date(Date.now() - OVERDUE_AFTER_DAYS * 24 * 60 * 60 * 1000) },
    },
  ],
});

const PRIORITY_RANK = `CASE "Issue"."priority" WHEN 'urgent' THEN 3 WHEN 'high' THEN 2 WHEN 'normal' THEN 1 ELSE 0 END`;

// `id` last, so that pages never repeat or skip issues with equal values.
const SORTS = {
  newest: [['created_at', 'DESC'], ['id', 'DESC']],
  oldest: [['created_at', 'ASC'], ['id', 'ASC']],
  supported: [['support_count', 'DESC'], ['created_at', 'DESC'], ['id', 'DESC']],
  // Staff only.
  priority: [[literal(PRIORITY_RANK), 'DESC'], ['created_at', 'ASC'], ['id', 'ASC']],
  urgency: [[literal('"Issue"."urgency" DESC NULLS LAST')], ['created_at', 'ASC'], ['id', 'ASC']],
  due: [[literal('"Issue"."due_date" ASC NULLS LAST')], ['created_at', 'ASC'], ['id', 'ASC']],
};
const STAFF_SORTS = ['priority', 'urgency', 'due'];

const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

// The number people quote is the start of the id: CF-1A2B3C4D (referenceOf in the portal and the app).
const REFERENCE = /^(?:cf-?)?([0-9a-f]{8})$/i;

/** Every word must appear somewhere in the report (or, for staff, the reporter's name). */
const searchWhere = (text, staff) =>
  text
    .trim()
    .split(/\s+/)
    .slice(0, 8)
    .map((word) => {
      const pattern = { [Op.iLike]: `%${escapeLike(word)}%` };
      const reference = REFERENCE.exec(word)?.[1].toLowerCase();
      return {
        [Op.or]: [
          { title: pattern },
          { description: pattern },
          { address: pattern },
          sqlWhere(literal(`REPLACE("Issue"."category", '_', ' ')`), pattern),
          ...(staff ? [sqlWhere(col('reporter.name'), pattern)] : []),
          ...(reference ? [sqlWhere(cast(col('Issue.id'), 'text'), { [Op.startsWith]: reference })] : []),
        ],
      };
    });

/**
 * @returns {{ where: object } | { status: number, message: string }}
 */
const buildWhere = (query, user) => {
  const staff = isStaff(user);
  const { assigned_to: assignedTo, priority, overdue, sort } = query;
  if ((assignedTo || priority || overdue || STAFF_SORTS.includes(sort)) && !staff) {
    return { status: 403, message: 'Only staff can filter or sort by assignment, priority or due date' };
  }
  if (query.mine === 'true' && !user) return { status: 401, message: 'Sign in to see your reports' };

  const all = [];
  if (query.status) all.push({ status: query.status });
  if (query.unresolved === 'true') all.push({ status: { [Op.ne]: 'Resolved' } });
  if (query.category) all.push({ category: query.category });
  if (query.needs_review === 'true') all.push({ needs_review: true });
  if (query.mine === 'true') all.push({ user_id: user.userId });
  if (assignedTo === 'me') all.push({ assigned_to: user.userId });
  else if (assignedTo === 'none') all.push({ assigned_to: null });
  else if (assignedTo) all.push({ assigned_to: assignedTo });
  if (priority) all.push({ priority });
  if (overdue === 'true') all.push(overdueWhere());
  if (query.q) all.push(...searchWhere(query.q, staff));
  return { where: all.length ? { [Op.and]: all } : {} };
};

const orderFor = (sort) => SORTS[sort] || SORTS.newest;

module.exports = { MAX_PAGE, MAX_UNPAGED, SORTS, buildWhere, orderFor, overdueWhere };
