const { QueryTypes } = require('sequelize');
const { RainDay, sequelize } = require('../models');
const { HEAVY_RAIN_MM, RAIN_CATEGORIES, refreshReasons } = require('./checkList');
const { highRisk } = require('./cityImports');
const { bounds } = require('./cityFiles');
const { today } = require('../utils/day');

// After a day of heavy rain, finished road and drain repairs are looked at again.

const YEAR_DAYS = 365; // repairs older than this are no longer watched for rain
const MAX_AGE_DAYS = 14; // rain entered later than this is only kept as a record

/** Plans one visit per repair for heavy rain that has not been dealt with. */
const planRainVisits = async () => {
  const planned = await sequelize.transaction(async (transaction) => {
    const days = await sequelize.query(
      'SELECT day, mm FROM rain_days WHERE mm >= :heavy AND planned_at IS NULL AND day >= CAST(:today AS date) - :maxAge ORDER BY day DESC FOR UPDATE',
      { type: QueryTypes.SELECT, replacements: { heavy: HEAVY_RAIN_MM, maxAge: MAX_AGE_DAYS, today: today() }, transaction }
    );
    if (!days.length) return 0;
    const [{ day, mm }] = days;
    const reason = `After ${Math.round(mm)} mm of rain on ${day}`;
    const visits = await sequelize.query(
      `INSERT INTO repair_checks (id, issue_id, kind, due_on, reason, repaired_at, created_at)
       SELECT gen_random_uuid(), i.id, 'rain', GREATEST(CAST(:today AS date), CAST(:day AS date) + 1), :reason, i.resolved_at, now()
         FROM issues i
        WHERE i.status = 'Resolved' AND i.category IN (:categories)
          AND i.resolved_at < CAST(:day AS date) + 1 AND i.resolved_at >= CAST(:day AS date) - ${YEAR_DAYS}
          AND NOT EXISTS (SELECT 1 FROM repair_checks c WHERE c.issue_id = i.id AND c.checked_at >= CAST(:day AS date) + 1)
       ON CONFLICT DO NOTHING RETURNING id`,
      { type: QueryTypes.SELECT, replacements: { day, today: today(), reason, categories: RAIN_CATEGORIES }, transaction }
    );
    await RainDay.update({ planned_at: new Date() }, { where: { day: days.map((row) => row.day) }, transaction });
    return visits.length;
  });
  await refreshReasons({ high: await highRisk() });
  return planned;
};

/** Someone reads the rain gauge, or the weather service answers. */
const saveRain = async ({ day, mm, source }) => {
  const before = await RainDay.findByPk(day);
  // What a person entered is not replaced by the automatic source.
  if (before && source === 'automatic' && before.source !== 'automatic') return before;
  if (before && before.mm === mm) return before;
  await RainDay.upsert({ day, mm, source, planned_at: before && mm <= before.mm ? before.planned_at : null });
  return RainDay.findByPk(day);
};

/**
 * Yesterday's rain from a weather service, when RAIN_URL is set, for example
 * https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&daily=precipitation_sum&past_days=3&forecast_days=1&timezone=Asia%2FKolkata
 * The answer must have daily.time and daily.precipitation_sum. Today is left
 * out, because it is not over.
 */
const fetchRain = async () => {
  const template = process.env.RAIN_URL;
  if (!template) return 0;
  const { south, west, north, east } = bounds();
  const url = template.replace('{lat}', ((south + north) / 2).toFixed(3)).replace('{lon}', ((west + east) / 2).toFixed(3));
  const reply = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!reply.ok) throw new Error(`The weather service answered ${reply.status}`);
  const { daily } = await reply.json();
  let saved = 0;
  for (const [index, day] of (daily?.time || []).entries()) {
    const mm = daily.precipitation_sum?.[index];
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day < today() && Number.isFinite(mm) && mm >= 0) {
      await saveRain({ day, mm, source: 'automatic' });
      saved += 1;
    }
  }
  return saved;
};

module.exports = { planRainVisits, saveRain, fetchRain };
