const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { today } = require('../utils/day');

// How urgent an open issue looks, 0 to 100, with the reasons in words. It only
// suggests a priority: staff decide. The points are here in one place so that
// anyone can see, and argue about, what counts.

const NEAR_M = 100;
const HOSPITAL_M = 200;
const LEVELS = [
  { from: 60, priority: 'urgent' },
  { from: 35, priority: 'high' },
  { from: 10, priority: 'normal' },
  { from: 0, priority: 'low' },
];
// What can hurt somebody.
const DANGER = { pothole: 15, traffic_signal: 25, fallen_tree: 20, drainage: 12, road_damage: 12, streetlight: 10, water_supply: 8, garbage: 5, other: 5 };
const DANGER_TEXT = {
  pothole: 'A pothole can throw riders', traffic_signal: 'A broken signal is dangerous', fallen_tree: 'A fallen tree blocks the way',
  drainage: 'An open or blocked drain', road_damage: 'Damaged road', streetlight: 'A dark street',
};

const box = (table, metres) => `${table}.latitude BETWEEN i.latitude - ${metres / 111320} AND i.latitude + ${metres / 111320}
  AND ${table}.longitude BETWEEN i.longitude - ${metres / 111320} / greatest(cos(radians(i.latitude)), 0.01)
                             AND i.longitude + ${metres / 111320} / greatest(cos(radians(i.latitude)), 0.01)`;
const metresTo = (table) => `sqrt(power((${table}.latitude - i.latitude) * 111320, 2) + power((${table}.longitude - i.longitude) * 111320 * cos(radians(i.latitude)), 2))`;
const nearest = (kind, metres) => `(SELECT json_build_object('name', p.name, 'm', round(${metresTo('p')}))
  FROM places p WHERE p.kind = '${kind}' AND ${box('p', metres)} AND ${metresTo('p')} <= ${metres} ORDER BY ${metresTo('p')} LIMIT 1)`;

/** Points and reasons from the facts about one issue. */
const judge = (facts) => {
  const parts = [];
  const add = (points, text) => { if (points > 0) parts.push({ points: Math.round(points), text }); };
  add(DANGER[facts.category] ?? 5, DANGER_TEXT[facts.category] || null);
  if (facts.support_count > 0) add(Math.min(20, 4 * facts.support_count), `${facts.support_count} other ${facts.support_count === 1 ? 'resident sees' : 'residents see'} it too`);
  if (facts.school) add(20, `${facts.school.m} m from a school: ${facts.school.name}`);
  if (facts.hospital) add(15, `${facts.hospital.m} m from a hospital: ${facts.hospital.name}`);
  if (facts.bus_stop) add(10, `${facts.bus_stop.m} m from a bus stop: ${facts.bus_stop.name}`);
  if (facts.failed_repairs > 0) add(Math.min(20, 12 + 4 * (facts.failed_repairs - 1)), facts.failed_repairs === 1 ? 'An earlier repair here failed' : `${facts.failed_repairs} earlier repairs here failed`);
  if (facts.earlier > 0) add(Math.min(12, 4 * facts.earlier), `Reported ${facts.earlier} ${facts.earlier === 1 ? 'time' : 'times'} before within a year`);
  if (facts.growth) add(10, 'The damage has grown since the last photo');
  if (facts.liable_days !== null && facts.liable_days >= 0 && facts.liable_days <= 45) {
    add(20, facts.liable_days === 0 ? 'The contractor is liable only until today' : `The contractor is liable for only ${facts.liable_days} more ${facts.liable_days === 1 ? 'day' : 'days'}`);
  }
  if (facts.age_days >= 7) add(Math.min(15, facts.age_days / 4), `Open for ${facts.age_days} days`);
  const points = Math.min(100, parts.reduce((sum, part) => sum + part.points, 0));
  return { points, reasons: parts.filter((part) => part.text).sort((a, b) => b.points - a.points) };
};

const suggestedPriority = (points) => (points === null || points === undefined ? null : LEVELS.find((level) => points >= level.from).priority);

/**
 * Works out the urgency of open issues again: the given ones, or all.
 * Resolved issues lose theirs.
 */
const refreshUrgency = async (issueIds = null, { transaction } = {}) => {
  if (issueIds && !issueIds.length) return 0;
  const rows = await sequelize.query(
    `SELECT i.id, i.category, i.support_count, i.urgency, i.urgency_reasons,
            CASE WHEN i.responsible_type = 'contractor' AND i.liable_until IS NOT NULL THEN i.liable_until - CAST(:today AS date) END AS liable_days,
            CAST(:today AS date) - i.created_at::date AS age_days,
            ${nearest('school', NEAR_M)} AS school, ${nearest('hospital', HOSPITAL_M)} AS hospital, ${nearest('bus_stop', NEAR_M)} AS bus_stop,
            (SELECT COUNT(*) FROM repair_checks c WHERE c.issue_id = i.id AND c.result = 'failed') AS failed_repairs,
            (SELECT COUNT(*) FROM issues o WHERE o.id <> i.id AND o.category = i.category AND ${box('o', 50)} AND ${metresTo('o')} <= 50
                AND o.created_at BETWEEN i.created_at - interval '1 year' AND i.created_at) AS earlier,
            COALESCE((SELECT (c.comparison->>'same_place')::boolean AND (c.comparison->>'changed_share')::real >= 0.02 FROM repair_checks c
                WHERE c.issue_id = i.id AND c.comparison IS NOT NULL ORDER BY c.checked_at DESC LIMIT 1), false) AS growth
       FROM issues i WHERE i.status <> 'Resolved' ${issueIds ? 'AND i.id IN (:issueIds)' : ''}`,
    { type: QueryTypes.SELECT, replacements: { issueIds, today: today() }, transaction }
  );
  const changed = [];
  for (const row of rows) {
    const { points, reasons } = judge({ ...row, failed_repairs: Number(row.failed_repairs), earlier: Number(row.earlier) });
    if (points !== row.urgency || JSON.stringify(reasons) !== JSON.stringify(row.urgency_reasons)) changed.push({ id: row.id, urgency: points, urgency_reasons: reasons });
  }
  for (let i = 0; i < changed.length; i += 500) {
    await sequelize.query(
      `UPDATE issues i SET urgency = x.urgency, urgency_reasons = x.urgency_reasons
         FROM jsonb_to_recordset(CAST(:changed AS jsonb)) AS x(id uuid, urgency int, urgency_reasons jsonb) WHERE i.id = x.id`,
      { replacements: { changed: JSON.stringify(changed.slice(i, i + 500)) }, transaction }
    );
  }
  await sequelize.query(
    `UPDATE issues SET urgency = NULL, urgency_reasons = NULL WHERE status = 'Resolved' AND urgency IS NOT NULL ${issueIds ? 'AND id IN (:issueIds)' : ''}`,
    { replacements: { issueIds, today: today() }, transaction }
  );
  return changed.length;
};

/** After a change: never lets a report or an update fail because of this. */
const urgencyLater = (issueId) => refreshUrgency([issueId]).catch((error) => console.warn('Could not work out the urgency:', error.message));

module.exports = { NEAR_M, HOSPITAL_M, judge, suggestedPriority, refreshUrgency, urgencyLater };
