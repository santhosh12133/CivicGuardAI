const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');

// Which closed complaints are worth a look, and why. One statement for the
// whole list, so that it is the same after an import, new rules, rain or a new
// prediction.

const HEAVY_RAIN_MM = 15;
const LOOK_BACK_DAYS = 365; // older closures are history, not work
// Rain brings back holes and floods; it does not break a street light.
const RAIN_CATEGORIES = ['pothole', 'road_damage', 'drainage'];

const REASON_SQL = `CASE
    WHEN NOT r.closed THEN NULL
    WHEN r.resident_fixed = false THEN 'resident'
    WHEN r.reading IN ('still_to_do', 'other_agency', 'cannot_act', 'no_detail') THEN r.reading
    WHEN r.risk IS NOT NULL AND r.risk >= :high THEN 'high_risk'
    WHEN r.category IN (:rainCategories) AND r.filed_on >= CURRENT_DATE - ${LOOK_BACK_DAYS} AND EXISTS (
      SELECT 1 FROM rain_days d WHERE d.mm >= ${HEAVY_RAIN_MM} AND d.day > COALESCE(r.closed_on, r.filed_on)) THEN 'heavy_rain'
    WHEN r.random_pick THEN 'random'
  END`;

/** Works out the reason again, for one import or for all. Returns how many changed. */
const refreshReasons = async ({ importId = null, high = null, transaction } = {}) => {
  const [, meta] = await sequelize.query(
    `UPDATE city_records r SET check_reason = ${REASON_SQL}
      WHERE ${importId ? 'r.import_id = :importId AND' : ''} r.check_reason IS DISTINCT FROM (${REASON_SQL})`,
    { replacements: { importId, high: high ?? 2, rainCategories: RAIN_CATEGORIES }, transaction }
  );
  return meta.rowCount;
};

// Somebody who lives there first, then what the closing note gives away, then the rest by risk.
const REASON_ORDER = `CASE r.check_reason WHEN 'resident' THEN 0 WHEN 'still_to_do' THEN 1 WHEN 'other_agency' THEN 2 WHEN 'high_risk' THEN 3
  WHEN 'heavy_rain' THEN 4 WHEN 'cannot_act' THEN 5 WHEN 'no_detail' THEN 6 WHEN 'random' THEN 7 END`;

/** The newest complaint in the files: "today" for a file that is some months old. */
const newestDay = async () => {
  const [row] = await sequelize.query('SELECT MAX(filed_on) AS day FROM city_records', { type: QueryTypes.SELECT });
  return row.day;
};

module.exports = { HEAVY_RAIN_MM, LOOK_BACK_DAYS, RAIN_CATEGORIES, REASON_ORDER, refreshReasons, newestDay };
