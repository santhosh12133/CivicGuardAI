const { randomInt } = require('crypto');
const { Op, QueryTypes } = require('sequelize');
const { sequelize, RepairAnswer, RepairCheck } = require('../models');

// What happens after "Resolved": planned visits to see whether the repair
// held, and who has to act when it did not. The letters are in drafts.js.

const DAY = 24 * 60 * 60 * 1000;
const CHECK_AFTER_DAYS = { day_30: 30, day_90: 90 };
// Look once more while the contractor still has to repair it for free.
const BEFORE_LIABILITY_ENDS_DAYS = 30;
// How many repairs there are for each one looked at early at random. 0: none.
const randomOneIn = () => Number.parseInt(process.env.RANDOM_CHECK_ONE_IN ?? '', 10) >= 0 ? Number(process.env.RANDOM_CHECK_ONE_IN) : 10;
const RANDOM_AFTER_DAYS = [3, 22]; // from 3 to 21 days after the repair
const RESPONSIBLE_TYPES = ['contractor', 'agency', 'city'];
const SAME_SPOT_M = 50;

const isoDate = (date) => new Date(date).toISOString().slice(0, 10);
const addDays = (date, days) => isoDate(new Date(date).getTime() + days * DAY);

// ---------------------------------------------------------------- planning

/** Plans a visit. Does nothing if one of that kind is already waiting. */
const planCheck = ({ issue, kind, dueOn, reason = null, transaction }) =>
  RepairCheck.bulkCreate(
    [{ issue_id: issue.id, kind, due_on: dueOn, reason, repaired_at: issue.resolved_at }],
    { ignoreDuplicates: true, transaction }
  );

/**
 * The visit before the contractor's liability ends. Call it when an issue is
 * resolved and whenever the responsible party or the date changes.
 */
const planLiabilityCheck = async (issue, { today = isoDate(Date.now()), transaction }) => {
  await RepairCheck.destroy({ where: { issue_id: issue.id, kind: 'liability', result: null }, transaction });
  const until = issue.liable_until;
  if (issue.status !== 'Resolved' || issue.responsible_type !== 'contractor' || !until || until < today) return;
  const planned = addDays(until, -BEFORE_LIABILITY_ENDS_DAYS);
  await planCheck({ issue, kind: 'liability', dueOn: planned < today ? today : planned, transaction });
};

/** An issue was just resolved: plan the visits. */
const startWatching = async (issue, { transaction }) => {
  await RepairAnswer.destroy({ where: { issue_id: issue.id }, transaction }); // about an earlier repair
  for (const [kind, days] of Object.entries(CHECK_AFTER_DAYS)) {
    await planCheck({ issue, kind, dueOn: addDays(issue.resolved_at, days), transaction });
  }
  // One repair in ten is looked at early, whoever made it. Nobody can tell which.
  const oneIn = randomOneIn();
  if (oneIn > 0 && randomInt(oneIn) === 0) {
    const dueOn = addDays(issue.resolved_at, randomInt(...RANDOM_AFTER_DAYS));
    await planCheck({ issue, kind: 'random', dueOn, reason: `Picked at random: 1 repair in ${oneIn}`, transaction });
  }
  await planLiabilityCheck(issue, { transaction });
};

/** An issue is no longer resolved: there is no repair to look at. */
const stopWatching = async (issue, { transaction }) => {
  await RepairCheck.destroy({ where: { issue_id: issue.id, result: null }, transaction });
  await RepairAnswer.destroy({ where: { issue_id: issue.id }, transaction });
};

// ---------------------------------------------------------------- who must act

/** The responsible party as staff see it, or null when nobody is recorded. */
const responsibleFor = (issue, today = isoDate(Date.now())) => {
  if (!issue.responsible_type) return null;
  const contractor = issue.responsible_type === 'contractor';
  return {
    type: issue.responsible_type,
    name: issue.responsible_name || null,
    liable_until: contractor ? issue.liable_until || null : null,
    // null: the end of the liability is not recorded.
    liable: contractor ? (issue.liable_until ? issue.liable_until >= today : null) : null,
  };
};

const daysBetween = (from, to) => Math.round((Date.parse(isoDate(to)) - Date.parse(isoDate(from))) / DAY);

// ---------------------------------------------------------------- the same spot

// Metres between issues i and o, precise enough at this range.
const METRES = `sqrt(power((i.latitude - o.latitude) * 111320, 2)
  + power((i.longitude - o.longitude) * 111320 * cos(radians(o.latitude)), 2))`;
// A box first, because it can use the index.
const SAME_SPOT = `i.category = o.category AND i.id <> o.id
  AND i.latitude BETWEEN o.latitude - 0.0005 AND o.latitude + 0.0005
  AND i.longitude BETWEEN o.longitude - 0.0005 / greatest(cos(radians(o.latitude)), 0.01)
                      AND o.longitude + 0.0005 / greatest(cos(radians(o.latitude)), 0.01)
  AND ${METRES} <= ${SAME_SPOT_M}`;

/** Repairs of the same kind at the same spot in the two years before this report. */
const findEarlierRepairs = async (issue) => {
  const rows = await sequelize.query(
    `SELECT i.id, i.title, i.resolved_at, i.responsible_type, i.responsible_name, i.liable_until,
            round(${METRES}) AS distance_m
       FROM issues o JOIN issues i ON ${SAME_SPOT}
      WHERE o.id = :id AND i.status = 'Resolved'
        AND i.resolved_at BETWEEN o.created_at - interval '2 years' AND o.created_at
      ORDER BY i.resolved_at DESC LIMIT 5`,
    { type: QueryTypes.SELECT, replacements: { id: issue.id } }
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    resolved_at: row.resolved_at,
    days_before: daysBetween(row.resolved_at, issue.created_at),
    distance_m: Number(row.distance_m),
    responsible: responsibleFor(row),
  }));
};

/** For each issue, how often the same problem was reported there in the year before. */
const countEarlierReports = async (issueIds) => {
  if (!issueIds.length) return new Map();
  const rows = await sequelize.query(
    `SELECT o.id, COUNT(*) AS n FROM issues o JOIN issues i ON ${SAME_SPOT}
      WHERE o.id IN (:issueIds) AND i.created_at BETWEEN o.created_at - interval '1 year' AND o.created_at
      GROUP BY o.id`,
    { type: QueryTypes.SELECT, replacements: { issueIds } }
  );
  return new Map(rows.map((row) => [row.id, Number(row.n)]));
};

// ---------------------------------------------------------------- residents

/** How people answered "Is it really fixed?" */
const countAnswers = async (issueId, { transaction } = {}) => {
  const rows = await RepairAnswer.findAll({ where: { issue_id: issueId }, attributes: ['fixed'], raw: true, transaction });
  const fixed = rows.filter((row) => row.fixed).length;
  return { fixed, not_fixed: rows.length - fixed };
};

// ---------------------------------------------------------------- statistics

/** For the overview. `inRange(column)` is an SQL condition on a timestamp. */
const repairStats = async ({ inRange, replacements }) => {
  const today = isoDate(Date.now());
  const [due, upcoming, visits, answers, proof, parties, [assigned]] = await Promise.all([
    RepairCheck.count({ where: { result: null, due_on: { [Op.lte]: today } } }),
    RepairCheck.count({ where: { result: null, due_on: { [Op.gt]: today } } }),
    sequelize.query(
      `SELECT kind, result, COUNT(*) AS n FROM repair_checks
        WHERE result IS NOT NULL AND ${inRange('checked_at')} GROUP BY kind, result`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      `SELECT COUNT(*) FILTER (WHERE fixed) AS fixed, COUNT(*) FILTER (WHERE NOT fixed) AS not_fixed
         FROM repair_answers WHERE ${inRange('updated_at')}`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      `SELECT COUNT(*) AS total, COUNT(resolved_photo_url) AS with_photo
         FROM issues WHERE status = 'Resolved' AND ${inRange('resolved_at')}`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      // One line per name whatever its capitals, in the spelling used most.
      `SELECT responsible_type AS type, mode() WITHIN GROUP (ORDER BY responsible_name) AS name,
              COUNT(*) FILTER (WHERE result = 'holding') AS holding, COUNT(*) FILTER (WHERE result = 'failed') AS failed
         FROM repair_checks
        WHERE result IN ('holding', 'failed') AND responsible_type IS NOT NULL AND ${inRange('checked_at')}
        GROUP BY responsible_type, lower(trim(coalesce(responsible_name, '')))
        ORDER BY COUNT(*) DESC, 2 LIMIT 10`,
      { type: QueryTypes.SELECT, replacements }
    ),
    // From the report to the first person it was given to. Who that was is only in the audit log.
    sequelize.query(
      `SELECT COUNT(*) AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY hours) AS median FROM (
         SELECT EXTRACT(EPOCH FROM MIN(a.created_at) - i.created_at) / 3600 AS hours FROM issues i JOIN audit_log a ON a.target_id = i.id::text
          WHERE a.action = 'issue.triaged' AND a.target_type = 'issue' AND a.details #>> '{assigned_to,to}' IS NOT NULL AND ${inRange('i.created_at')}
          GROUP BY i.id) first`,
      { type: QueryTypes.SELECT, replacements }
    ),
  ]);
  const count = (result, kinds) =>
    visits.filter((row) => row.result === result && (!kinds || kinds.includes(row.kind))).reduce((sum, row) => sum + Number(row.n), 0);
  return {
    due,
    upcoming,
    visited: { holding: count('holding'), failed: count('failed'), unclear: count('unclear'), not_found: count('not_found') },
    after30Days: { holding: count('holding', ['day_30']), failed: count('failed', ['day_30']) },
    after90Days: { holding: count('holding', ['day_90']), failed: count('failed', ['day_90']) },
    residents: { fixed: Number(answers[0].fixed), notFixed: Number(answers[0].not_fixed) },
    closures: { total: Number(proof[0].total), withPhoto: Number(proof[0].with_photo) },
    assigned: { total: Number(assigned.n), medianHours: assigned.median === null ? null : Math.round(assigned.median * 10) / 10 },
    byResponsible: parties.map((row) => ({ type: row.type, name: row.name, holding: Number(row.holding), failed: Number(row.failed) })),
  };
};

module.exports = {
  RESPONSIBLE_TYPES,
  isoDate,
  daysBetween,
  planCheck,
  planLiabilityCheck,
  startWatching,
  stopWatching,
  responsibleFor,
  findEarlierRepairs,
  countEarlierReports,
  countAnswers,
  repairStats,
};
