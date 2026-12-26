const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { today } = require('../utils/day');

// How well the repairs of each contractor hold, compared with what could be
// expected on such roads. A place that was reported many times before fails
// more often whoever repairs it, so a contractor with bad roads is not blamed
// for the roads.

const MIN_CHECKED = 100; // checked repairs; below that no score is shown
const STEADY = 5; // failures added on both sides, so that luck counts less

const near = (o, i) => `${o}.latitude BETWEEN ${i}.latitude - 0.0005 AND ${i}.latitude + 0.0005 AND ${o}.longitude BETWEEN ${i}.longitude - 0.0005 AND ${i}.longitude + 0.0005`;

/** One line per checked repair: the latest visit that could tell. */
const checkedRepairs = () =>
  sequelize.query(
    `WITH ours AS (
       SELECT DISTINCT ON (c.issue_id, c.repaired_at) c.responsible_name AS contractor, i.category, c.result = 'failed' AS failed,
              (SELECT COUNT(*) FROM issues o WHERE o.id <> i.id AND o.category = i.category AND ${near('o', 'i')}
                 AND o.created_at BETWEEN i.created_at - interval '1 year' AND i.created_at) AS earlier
         FROM repair_checks c JOIN issues i ON i.id = c.issue_id
        WHERE c.result IN ('holding', 'failed') AND c.responsible_type = 'contractor' AND c.responsible_name IS NOT NULL
        ORDER BY c.issue_id, c.repaired_at, (c.result = 'failed') DESC, c.checked_at DESC
     ), files AS (
       SELECT DISTINCT ON (v.record_id) r.contractor, r.category, v.result = 'damage' AS failed,
              (SELECT COUNT(*) FROM city_records o WHERE o.id <> r.id AND o.category = r.category AND ${near('o', 'r')}
                 AND o.filed_on BETWEEN r.filed_on - 365 AND r.filed_on) AS earlier
         FROM site_visits v JOIN city_records r ON r.id = v.record_id
        WHERE v.result IN ('damage', 'no_damage') AND r.contractor IS NOT NULL AND NOT v.second
        ORDER BY v.record_id, v.visited_at DESC
     )
     SELECT trim(contractor) AS contractor, category, failed, earlier FROM ours
     UNION ALL SELECT trim(contractor), category, failed, earlier FROM files`,
    { type: QueryTypes.SELECT }
  );

const history = (earlier) => (earlier === 0 ? 'none' : earlier <= 2 ? 'some' : 'many');

/** Pure, so that it can be tested by hand: rows of { contractor, category, failed, earlier }. */
const scoreContractors = (rows, { minimum = MIN_CHECKED } = {}) => {
  const overall = rows.length ? rows.filter((row) => row.failed).length / rows.length : 0;
  const groups = new Map();
  const groupOf = (row) => `${row.category}|${history(Number(row.earlier))}`;
  for (const row of rows) {
    const group = groups.get(groupOf(row)) || { checked: 0, failed: 0 };
    group.checked += 1;
    if (row.failed) group.failed += 1;
    groups.set(groupOf(row), group);
  }
  const contractors = new Map();
  for (const row of rows) {
    const key = row.contractor.toLowerCase().replace(/\s+/g, ' ');
    const own = contractors.get(key) || { names: new Map(), checked: 0, failed: 0, expected: 0, hard: 0 };
    own.names.set(row.contractor, (own.names.get(row.contractor) || 0) + 1);
    own.checked += 1;
    if (row.failed) own.failed += 1;
    if (Number(row.earlier) > 0) own.hard += 1;
    const group = groups.get(groupOf(row));
    own.expected += (group.failed + 10 * overall) / (group.checked + 10); // small groups lean towards the average
    contractors.set(key, own);
  }
  return [...contractors.values()]
    .map((own) => {
      const name = [...own.names].sort((a, b) => b[1] - a[1])[0][0];
      if (own.checked < minimum) return { name, checked: own.checked, needed: minimum - own.checked, score: null };
      const ratio = (own.failed + STEADY) / (own.expected + STEADY);
      return {
        name, checked: own.checked, needed: 0, failed: own.failed, expected: Math.round(own.expected * 10) / 10,
        reported_before: own.hard,
        // 50: as expected on such roads. Higher is better.
        score: Math.round(Math.max(0, Math.min(100, 100 / (1 + ratio)))),
        verdict: ratio <= 0.8 ? 'better' : ratio >= 1.25 ? 'worse' : 'as_expected',
      };
    })
    // Those with a score first, the worst on top; then the ones closest to having one.
    .sort((a, b) => (a.score === null) - (b.score === null) || (a.score ?? 0) - (b.score ?? 0) || b.checked - a.checked);
};

const contractorScores = async () => scoreContractors(await checkedRepairs());

/** Finished works near a place, or with the same job code: who made them and until when they are liable. */
const worksNear = async ({ latitude, longitude, jobCode = null, category = null }) => {
  const placed = latitude !== null && latitude !== undefined && longitude !== null;
  const metres = 'sqrt(power((w.latitude - :latitude) * 111320, 2) + power((w.longitude - :longitude) * 111320 * cos(radians(:latitude)), 2))';
  return sequelize.query(
    `SELECT w.id, w.job_code, w.contractor, w.category, w.description, w.address, w.completed_on, w.liable_until,
            w.liable_until >= CAST(:today AS date) AS liable, ${placed ? `round(${metres})` : 'NULL'} AS distance_m
       FROM works w
      WHERE (${jobCode ? 'w.job_code = :jobCode' : 'false'} OR ${placed ? `(w.latitude BETWEEN :latitude - 0.001 AND :latitude + 0.001 AND w.longitude BETWEEN :longitude - 0.001 AND :longitude + 0.001 AND ${metres} <= 60)` : 'false'})
      ORDER BY ${jobCode ? 'w.job_code = :jobCode DESC,' : ''} (w.category IS NOT DISTINCT FROM :category) DESC, w.completed_on DESC LIMIT 5`,
    { type: QueryTypes.SELECT, replacements: { latitude: placed ? Number(latitude) : null, longitude: placed ? Number(longitude) : null, jobCode, category, today: today() } }
  );
};

module.exports = { MIN_CHECKED, scoreContractors, contractorScores, worksNear };
