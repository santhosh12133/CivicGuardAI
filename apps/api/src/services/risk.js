const { QueryTypes } = require('sequelize');
const { RiskCheck, RiskModel, sequelize } = require('../models');
const { CATEGORY_IDS } = require('../constants/categories');
const helper = require('./helper');
const { refreshReasons } = require('./checkList');
const { getSetting, setSetting } = require('./settings');
const { forLog } = require('../config/logger');

// Which finished repairs are likely to be reported again within 90 days. The
// helper service learns that from the city's own closed complaints: from files
// that have positions and closing dates, and from reports made in CivicFix.

const SCORE_DAYS = 120; // closures that are scored: the ones where a visit still helps
const MAX_RECORDS = 700_000; // the newest ones
const JOB = 'risk_job';

// PostgreSQL writes the columns as JSON text that is passed on as it is: half a
// million complaints never become objects here, on a server with little memory.
const allRecords = async () => {
  const [row] = await sequelize.query(
    `WITH both_kinds AS (
       SELECT 'r' || id AS key, latitude, longitude, filed_on AS filed, CASE WHEN closed THEN closed_on END AS closed, category
         FROM city_records WHERE latitude IS NOT NULL
       UNION ALL
       SELECT 'i' || id, latitude, longitude, created_at::date, resolved_at::date, category FROM issues
     ), newest AS (SELECT * FROM both_kinds ORDER BY filed DESC, key LIMIT ${MAX_RECORDS}),
     placed AS MATERIALIZED (SELECT *, row_number() OVER (ORDER BY filed, key) - 1 AS place FROM newest)
     SELECT json_build_object(
              'lat', COALESCE(json_agg(latitude ORDER BY place), '[]'), 'lon', COALESCE(json_agg(longitude ORDER BY place), '[]'),
              'filed', COALESCE(json_agg(filed - DATE '1970-01-01' ORDER BY place), '[]'),
              'closed', COALESCE(json_agg(closed - DATE '1970-01-01' ORDER BY place), '[]'),
              'category', COALESCE(json_agg(array_position(ARRAY[:categories]::text[], category::text) ORDER BY place), '[]'))::text AS columns,
            (SELECT COALESCE(json_agg(json_build_array(place, key) ORDER BY place), '[]') FROM placed
              WHERE closed >= (SELECT MAX(filed) FROM placed) - ${SCORE_DAYS}) AS wanted
       FROM placed`,
    { type: QueryTypes.SELECT, replacements: { categories: CATEGORY_IDS } }
  );
  return row; // { columns: JSON text, wanted: [[place, key]] }
};

const currentModel = () => RiskModel.findOne({ order: [['id', 'DESC']] });
const highOf = (model) => (model && !model.paused_at ? model.metrics.high : null);

/** Scores the closures of the last months with the current model. Returns how many. */
const scoreClosures = async ({ records = null } = {}) => {
  const model = await currentModel();
  if (!model || model.paused_at || !helper.isSetUp()) return 0;
  const { columns, wanted } = records || (await allRecords());
  if (!wanted.length) return 0;
  const keys = new Map(wanted);
  const { rows, risk, reasons } = await helper.scoreRisk(
    `{"model":${JSON.stringify(model.payload)},"records":${columns},"wanted":${JSON.stringify([...keys.keys()])}}`
  );
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000).map((place, k) => ({ key: keys.get(place), risk: risk[i + k], reasons: reasons[i + k] }));
    for (const [letter, table, type, dated] of [['r', 'city_records', 'int', ', risk_on = CURRENT_DATE'], ['i', 'issues', 'uuid', '']]) {
      const mine = part.filter((item) => item.key[0] === letter).map((item) => ({ ...item, id: item.key.slice(1) }));
      if (mine.length) {
        await sequelize.query(
          `UPDATE ${table} t SET risk = x.risk, risk_reasons = x.reasons${dated}
             FROM jsonb_to_recordset(CAST(:mine AS jsonb)) AS x(id text, risk real, reasons jsonb) WHERE t.id = CAST(x.id AS ${type})`,
          { replacements: { mine: JSON.stringify(mine) } }
        );
      }
    }
  }
  await refreshReasons({ high: highOf(model) });
  return rows.length;
};

let working = null;
/** Learns from all closures, in the background. Only one at a time. */
const learn = ({ userId = null } = {}) => {
  if (working) return working;
  const say = (status, message = null) => setSetting(JOB, { status, message, at: new Date().toISOString() });
  working = (async () => {
    await say('running');
    try {
      const records = await allRecords();
      const result = await helper.trainRisk(records.columns);
      await RiskModel.create({ payload: { features: result.features, booster: result.booster, steps: result.steps }, metrics: result.metrics, created_by: userId });
      // Older ones are kept for the record, without their weight.
      await sequelize.query(`UPDATE risk_models SET payload = '{}'::jsonb WHERE id < (SELECT MAX(id) FROM risk_models)`);
      await scoreClosures({ records });
      await say('done');
    } catch (error) {
      if (!(error instanceof helper.HelperError)) console.error('Could not learn from the records:', forLog(error));
      await say('failed', error instanceof helper.HelperError ? error.message : 'Something went wrong. Please try again.').catch(() => {});
    } finally {
      working = null;
    }
  })();
  return working;
};
const jobState = async () => {
  const state = await getSetting(JOB);
  // Left over from a server that was stopped.
  if (state?.status === 'running' && !working) return { ...state, status: 'failed', message: 'The server was restarted. Please try again.' };
  return state;
};

// ---------------------------------------------------------------- the monthly check

const MIN_CLOSURES = 200;
const MIN_REPEATS = 20;
const WORTH_IT = 1.3; // the riskiest tenth must come back this much more often than all

/** Pure: does a list ordered by risk still find more repeats than chance? null: too few to say. */
const judgeMonth = ({ closures, repeats, top, topRepeats }) => {
  if (closures < MIN_CLOSURES || repeats < MIN_REPEATS || !top) return null;
  return topRepeats / top >= WORTH_IT * (repeats / closures);
};

/**
 * Compares what was predicted with what happened, for closures whose 90 days
 * have passed. When the prediction no longer works it is switched off and staff
 * decide by hand, until someone has it learn again.
 */
const checkMonth = async ({ month = `${new Date().toISOString().slice(0, 7)}-01` } = {}) => {
  const model = await currentModel();
  if (!model) return null;
  const [row] = await sequelize.query(
    `WITH newest AS (SELECT MAX(filed_on) AS day FROM city_records),
     scored AS (
       SELECT r.risk, EXISTS (
                SELECT 1 FROM city_records o WHERE o.id <> r.id AND o.category = r.category
                   AND o.filed_on > r.closed_on AND o.filed_on <= r.closed_on + 90
                   AND o.latitude BETWEEN r.latitude - 0.00045 AND r.latitude + 0.00045
                   AND o.longitude BETWEEN r.longitude - 0.00045 AND r.longitude + 0.00045) AS again
         FROM city_records r, newest
        WHERE r.risk IS NOT NULL AND r.latitude IS NOT NULL AND r.risk_on <= r.closed_on + 30
          AND r.closed_on <= newest.day - 90 AND r.closed_on > newest.day - 90 - 92
     ), ranked AS (SELECT again, ntile(10) OVER (ORDER BY risk DESC) AS tenth FROM scored)
     SELECT COUNT(*) AS closures, COUNT(*) FILTER (WHERE again) AS repeats,
            COUNT(*) FILTER (WHERE tenth = 1) AS top, COUNT(*) FILTER (WHERE tenth = 1 AND again) AS top_repeats FROM ranked`,
    { type: QueryTypes.SELECT }
  );
  const facts = { closures: Number(row.closures), repeats: Number(row.repeats), top: Number(row.top), topRepeats: Number(row.top_repeats) };
  const ok = judgeMonth(facts);
  await RiskCheck.upsert({
    month, model_id: model.id, closures: facts.closures, ok,
    repeat_rate: facts.closures ? facts.repeats / facts.closures : null, top_rate: facts.top ? facts.topRepeats / facts.top : null,
  });
  if (ok === false && !model.paused_at) {
    await model.update({ paused_at: new Date(), paused_reason: 'The monthly check found that it no longer picks out the repairs that fail.' });
    await refreshReasons({ high: null });
  }
  return ok;
};
const checkedThisMonth = async () => Boolean(await RiskCheck.count({ where: { month: `${new Date().toISOString().slice(0, 7)}-01` } }));

module.exports = { currentModel, highOf, learn, jobState, scoreClosures, judgeMonth, checkMonth, checkedThisMonth };
