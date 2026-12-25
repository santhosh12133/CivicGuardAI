const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { newestDay } = require('./checkList');

// Which wards to inspect first: where most complaints are to be expected in the
// next 90 days. Half of the forecast is the pace of the last 90 days, half the
// pace of the last year. Tested on Bengaluru's own file, see
// docs/architecture/city-records.md.
//
// Cities redraw their wards: Bengaluru did in August and September 2026, and a
// name can then mean another area. So only the time since the wards of today
// are in use is looked at.

const BLOCK = 30; // days
const SAME_WARDS = 0.9;
const ENOUGH = 5; // complaints in 30 days; a ward with fewer can be missing by chance

/** Pure: how many days back the wards of the newest 30 days are the ones in use, 30 to 365. */
const sameWardsFor = (rows) => {
  const blocks = Array.from({ length: 12 }, () => new Map());
  for (const { ward, block, n } of rows) blocks[Math.min(11, block)].set(ward, (blocks[Math.min(11, block)].get(ward) || 0) + Number(n));
  const [now] = blocks;
  const shareIn = (counts, others) => {
    let all = 0;
    let known = 0;
    for (const [ward, n] of counts) {
      if (n < ENOUGH) continue;
      all += n;
      if (others.has(ward)) known += n;
    }
    return all ? known / all : 1;
  };
  let same = 1;
  while (same < 12 && shareIn(blocks[same], now) >= SAME_WARDS && shareIn(now, blocks[same]) >= SAME_WARDS) same += 1;
  return same === 12 ? 365 : same * BLOCK;
};
const daysOfSameWards = async (asOf) =>
  sameWardsFor(
    await sequelize.query(
      `SELECT lower(ward) AS ward, (CAST(:asOf AS date) - filed_on) / ${BLOCK} AS block, COUNT(*) AS n FROM city_records
        WHERE ward IS NOT NULL AND filed_on > CAST(:asOf AS date) - 365 AND filed_on <= CAST(:asOf AS date) GROUP BY 1, 2`,
      { type: QueryTypes.SELECT, replacements: { asOf } }
    )
  );

const FORECAST = (category) => `
  in_use AS (
    SELECT DISTINCT lower(ward) AS ward FROM city_records
     WHERE ward IS NOT NULL AND filed_on > CAST(:asOf AS date) - ${BLOCK} AND filed_on <= CAST(:asOf AS date)
  ), pace AS (
    SELECT lower(ward) AS ward, COUNT(*) FILTER (WHERE filed_on > CAST(:asOf AS date) - 90) AS recent, COUNT(*) AS longer
      FROM city_records
     WHERE ward IS NOT NULL AND filed_on > CAST(:asOf AS date) - CAST(:window AS int) AND filed_on <= CAST(:asOf AS date) ${category ? 'AND category = :category' : ''}
     GROUP BY 1
  ), forecast AS (
    SELECT ward, COALESCE(recent, 0) AS recent, COALESCE(longer, 0) AS longer,
           45.0 * COALESCE(recent, 0) / LEAST(90, CAST(:window AS int)) + 45.0 * COALESCE(longer, 0) / CAST(:window AS int) AS expected
      FROM in_use LEFT JOIN pace USING (ward)
  )`;

const daysBefore = (day, days) => new Date(Date.parse(day) - days * 86_400_000).toISOString().slice(0, 10);

const rankWards = async ({ category = null, limit = 1000 } = {}) => {
  const day = await newestDay();
  if (!day) return { day: null, window: null, wards: [], tested: null };
  const window = await daysOfSameWards(day);
  const wards = await sequelize.query(
    `WITH ${FORECAST(category)}, facts AS (
       SELECT lower(ward) AS ward, mode() WITHIN GROUP (ORDER BY ward) AS name,
              COUNT(*) FILTER (WHERE closed AND check_reason IS NOT NULL AND check_reason <> 'random' AND visited_at IS NULL AND decision IS NULL AND handed_over IS NULL) AS to_check,
              COUNT(*) FILTER (WHERE visit_result = 'damage') AS failed_visits, COUNT(*) FILTER (WHERE visit_result = 'no_damage') AS good_visits,
              round(avg(risk)::numeric, 3) AS mean_risk
         FROM city_records WHERE ward IS NOT NULL AND filed_on > CAST(:asOf AS date) - 365 AND filed_on <= CAST(:asOf AS date) ${category ? 'AND category = :category' : ''}
        GROUP BY 1
     )
     SELECT name AS ward, round(expected, 1) AS expected, recent, longer, to_check, failed_visits, good_visits, mean_risk
       FROM forecast JOIN facts USING (ward) WHERE expected > 0 ORDER BY forecast.expected DESC, name LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { asOf: day, window, category, limit } }
  );
  const numbers = ['expected', 'recent', 'longer', 'to_check', 'failed_visits', 'good_visits'];
  return {
    day,
    window, // how many days the forecast looks back: fewer than 365 after the wards were redrawn
    wards: wards.map((row) => ({ ...row, ...Object.fromEntries(numbers.map((name) => [name, Number(row[name])])), mean_risk: row.mean_risk === null ? null : Number(row.mean_risk) })),
    tested: await testRanking({ day, category, window }),
  };
};

/**
 * Was the list right? Makes it as it would have been 90 days ago (30 if the
 * wards were redrawn since) and counts what share of the complaints that came
 * then were in its first fifth. Null when it can't be tested yet.
 */
const testRanking = async ({ day, category = null, window = null }) => {
  const same = window ?? (await daysOfSameWards(day));
  const days = same >= 90 + BLOCK ? 90 : same >= 2 * BLOCK ? 30 : null;
  if (!days) return null;
  const asOf = daysBefore(day, days);
  const [row] = await sequelize.query(
    `WITH ${FORECAST(category)}, came AS (
       SELECT lower(ward) AS ward, COUNT(*) AS n FROM city_records
        WHERE ward IS NOT NULL AND filed_on > CAST(:asOf AS date) AND filed_on <= CAST(:day AS date) ${category ? 'AND category = :category' : ''} GROUP BY 1
     ), both_sides AS (SELECT ward, COALESCE(expected, 0) AS expected, COALESCE(n, 0) AS n FROM forecast FULL JOIN came USING (ward)),
     ranked AS (SELECT n, ntile(5) OVER (ORDER BY expected DESC, ward) AS listed, ntile(5) OVER (ORDER BY n DESC) AS best FROM both_sides)
     SELECT COUNT(*) AS wards, SUM(n) AS came, SUM(n) FILTER (WHERE listed = 1) AS listed, SUM(n) FILTER (WHERE best = 1) AS best FROM ranked`,
    { type: QueryTypes.SELECT, replacements: { asOf, day, category, window: await daysOfSameWards(asOf) } }
  );
  const came = Number(row.came);
  if (Number(row.wards) < 10 || came < 100) return null;
  return { days, wards: Number(row.wards), complaints: came, found: Number(row.listed) / came, possible: Number(row.best) / came };
};

module.exports = { sameWardsFor, rankWards, testRanking };
