const crypto = require('crypto');
const fs = require('fs');
const { Op, QueryTypes } = require('sequelize');
const { CityImport, sequelize } = require('../models');
const { CsvError, readCsv } = require('../utils/csvReader');
const { FileError, RowError, ROWS, readHeader } = require('./cityFiles');
const { READINGS, readNote } = require('./noteReader');
const { noteRules } = require('./settings');
const { refreshReasons } = require('./checkList');
const { isoDate } = require('./repairs');
const { forLog } = require('../config/logger');

// Files are read in the background, one after the other, and their progress is
// kept in the database. Reading a file again only updates what changed, so a
// file that was interrupted can simply be uploaded again.

const BATCH = 1000;
const MAX_REFUSED_ROWS = 1000; // kept in full, for the list to download

/** One closure in ten. Nobody outside can work out which: it depends on the server's secret. */
const isRandomPick = (ref) => crypto.createHmac('sha256', process.env.JWT_SECRET || '').update(`random-check:${ref}`).digest().readUInt32BE(0) % 10 === 0;

const RECORD_COLUMNS = {
  ref: 'text', category: 'text', kind_text: 'text', ward: 'text', address: 'text', latitude: 'numeric', longitude: 'numeric',
  filed_on: 'date', closed: 'boolean', closed_on: 'date', note: 'text', contractor: 'text', job_code: 'text', liable_until: 'date',
  reading: 'text', agency: 'text', random_pick: 'boolean',
};
const fields = (columns) => Object.keys(columns).join(', ');
const types = (columns) => Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(', ');
const updates = (columns, except) => Object.keys(columns).filter((name) => !except.includes(name)).map((name) => `${name} = EXCLUDED.${name}`).join(', ');
const changed = (table, columns, except) =>
  `(${Object.keys(columns).filter((name) => !except.includes(name)).map((name) => `${table}.${name}`).join(', ')}) IS DISTINCT FROM (${Object.keys(columns).filter((name) => !except.includes(name)).map((name) => `EXCLUDED.${name}`).join(', ')})`;

const WORK_COLUMNS = {
  job_code: 'text', contractor: 'text', category: 'text', description: 'text', ward: 'text', address: 'text',
  latitude: 'numeric', longitude: 'numeric', completed_on: 'date', liable_until: 'date',
};

// What was visited or decided about a record stays when the file is read again.
const SAVE = {
  complaints: `INSERT INTO city_records (${fields(RECORD_COLUMNS)}, import_id, created_at, updated_at)
    SELECT ${fields(RECORD_COLUMNS)}, :importId, now(), now() FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(${types(RECORD_COLUMNS)})
    ON CONFLICT (ref) DO UPDATE SET ${updates(RECORD_COLUMNS, ['ref'])}, import_id = EXCLUDED.import_id, updated_at = now(),
      risk = CASE WHEN city_records.closed AND EXCLUDED.closed THEN city_records.risk END
    WHERE ${changed('city_records', RECORD_COLUMNS, ['ref'])}
    RETURNING (xmax = 0) AS added`,
  works: `INSERT INTO works (${fields(WORK_COLUMNS)}, import_id, created_at)
    SELECT ${fields(WORK_COLUMNS)}, :importId, now() FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(${types(WORK_COLUMNS)})
    ON CONFLICT (job_code, address) DO UPDATE SET ${updates(WORK_COLUMNS, ['job_code', 'address'])}, import_id = EXCLUDED.import_id
    WHERE ${changed('works', WORK_COLUMNS, ['job_code', 'address'])}
    RETURNING (xmax = 0) AS added`,
  // An answer to a complaint that is not in the records comes back without `added`: see save().
  answers: `WITH x AS (SELECT * FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(ref text, resident_fixed boolean, resident_on date)),
    changed AS (
      UPDATE city_records r SET resident_fixed = x.resident_fixed, resident_on = x.resident_on, updated_at = now() FROM x
       WHERE r.ref = x.ref AND x.resident_on >= COALESCE(r.resident_on, x.resident_on) AND (r.resident_fixed, r.resident_on) IS DISTINCT FROM (x.resident_fixed, x.resident_on)
      RETURNING r.ref)
    SELECT x.ref, changed.ref IS NOT NULL AS updated, EXISTS (SELECT 1 FROM city_records r WHERE r.ref = x.ref) AS known FROM x LEFT JOIN changed ON changed.ref = x.ref`,
  places: `INSERT INTO places (kind, name, latitude, longitude, import_id, created_at)
    SELECT kind, name, latitude, longitude, :importId, now() FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(kind text, name text, latitude numeric, longitude numeric)
    ON CONFLICT (kind, name, latitude, longitude) DO NOTHING RETURNING true AS added`,
  rain: `INSERT INTO rain_days (day, mm, source, created_at)
    SELECT day, mm, 'file', now() FROM jsonb_to_recordset(CAST(:rows AS jsonb)) AS x(day date, mm real)
    ON CONFLICT (day) DO UPDATE SET mm = EXCLUDED.mm, source = 'file',
      planned_at = CASE WHEN EXCLUDED.mm > rain_days.mm THEN NULL ELSE rain_days.planned_at END
    WHERE rain_days.mm IS DISTINCT FROM EXCLUDED.mm RETURNING (xmax = 0) AS added`,
};
// The same key twice in one statement is an error in PostgreSQL; the later row counts.
const KEY = {
  complaints: (row) => row.ref,
  works: (row) => `${row.job_code}\n${row.address}`,
  answers: (row) => row.ref,
  places: (row) => JSON.stringify(row),
  rain: (row) => row.day,
};

/**
 * Reads a whole file into the database.
 *
 * @param {CityImport} job
 * @param {string} file path of the uploaded file
 */
const importFile = async (job, file, { placeKind = null } = {}) => {
  const { kind } = job;
  const today = isoDate(Date.now());
  const rules = kind === 'complaints' ? (await noteRules()).rules : null;
  const totals = { rows_read: 0, added: 0, updated: 0, unchanged: 0, skipped: 0, refused: 0 };
  const reasons = {};
  const refusedRows = [];
  let header = null;
  let batch = new Map();

  const refuse = (line, name, reason) => {
    totals.refused += 1;
    reasons[reason] = (reasons[reason] || 0) + 1;
    if (refusedRows.length < MAX_REFUSED_ROWS) refusedRows.push({ line, ref: name, reason });
  };
  const save = async () => {
    if (batch.size && kind === 'answers') {
      const lines = new Map([...batch.values()].map((row) => [row.ref, row.line]));
      const saved = await sequelize.query(SAVE.answers, { type: QueryTypes.SELECT, replacements: { rows: JSON.stringify([...batch.values()]) } });
      for (const row of saved) {
        if (row.updated) totals.updated += 1;
        else if (row.known) totals.unchanged += 1;
        else refuse(lines.get(row.ref), row.ref, 'This complaint is not in the records');
      }
      batch = new Map();
    }
    if (batch.size) {
      const saved = await sequelize.query(SAVE[kind], {
        type: QueryTypes.SELECT, replacements: { rows: JSON.stringify([...batch.values()]), importId: job.id },
      });
      const added = saved.filter((row) => row.added).length;
      totals.added += added;
      totals.updated += saved.length - added;
      totals.unchanged += batch.size - saved.length;
      batch = new Map();
    }
    await job.update({ ...totals, refused_reasons: { ...reasons } });
  };

  for await (const { line, cells } of readCsv(file)) {
    if (!header) {
      header = readHeader(kind, cells);
      await job.update({ columns_used: header.used, columns_ignored: header.ignored });
      continue;
    }
    totals.rows_read += 1;
    const get = (field) => (header.columns[field] === undefined ? '' : cells[header.columns[field]] || '');
    try {
      const row = ROWS[kind](get, today, { placeKind });
      if (row === null) totals.skipped += 1;
      else {
        if (kind === 'complaints') {
          const read = row.closed ? readNote(row.note, rules) : { reading: null, agency: null };
          Object.assign(row, { reading: read.reading, agency: read.agency, random_pick: isRandomPick(row.ref) });
        }
        // The same number twice: the later row counts.
        if (batch.has(KEY[kind](row))) totals.unchanged += 1;
        batch.set(KEY[kind](row), kind === 'answers' ? { ...row, line } : row);
      }
    } catch (error) {
      if (!(error instanceof RowError)) throw error;
      refuse(line, get('ref') || get('job') || get('name') || get('day'), error.message);
    }
    if (batch.size >= BATCH) await save();
    // Let other requests in between: a file can have a million rows.
    if (totals.rows_read % 250 === 0) await new Promise((resolve) => { setImmediate(resolve); });
  }
  if (!header) throw new FileError('The file is empty.');
  await save();
  if (kind === 'complaints') await refreshReasons({ importId: job.id, high: await highRisk() });
  if (kind === 'answers') await refreshReasons({ high: await highRisk() });
  await job.update({ refused_rows: refusedRows, status: 'done', finished_at: new Date() });
};

/** The risk above which a closure is among the riskiest tenth, or null without a working model. */
const highRisk = async () => {
  const [model] = await sequelize.query('SELECT metrics, paused_at FROM risk_models ORDER BY id DESC LIMIT 1', { type: QueryTypes.SELECT });
  return model && !model.paused_at ? model.metrics.high : null;
};

// ---------------------------------------------------------------- the queue

let queue = Promise.resolve();
const afterImport = [];

/** Reads the file when the ones before it are done, then deletes it. */
const queueImport = (job, file, options) => {
  queue = queue.then(async () => {
    try {
      await job.update({ status: 'running' });
      await importFile(job, file, options);
      for (const work of afterImport) await work(job);
    } catch (error) {
      const known = error instanceof CsvError || error instanceof FileError;
      if (!known) console.error('Could not read a city file:', forLog(error));
      await job
        .update({ status: 'failed', error: known ? error.message : 'Something went wrong while reading this file. Please try again.', finished_at: new Date() })
        .catch(() => {});
    } finally {
      await fs.promises.rm(file, { force: true }).catch(() => {});
    }
  });
  return queue;
};
const importsDone = () => queue;
/** Work that follows an import, such as planning visits after heavy rain. */
const onImport = (work) => afterImport.push(work);

/** A file that was being read when the server stopped is gone: say so. One that is still read is saved every second or so. */
const failInterrupted = (now = Date.now()) =>
  CityImport.update(
    { status: 'failed', error: 'The server was restarted while reading this file. Upload it again; what was already read is kept.', finished_at: new Date() },
    { where: { status: ['waiting', 'running'], updated_at: { [Op.lt]: new Date(now - 10 * 60 * 1000) } } }
  );

/** Reads all closing notes again, after the rules were changed. */
const rereadNotes = async () => {
  const { rules } = await noteRules();
  let last = 0;
  for (;;) {
    const rows = await sequelize.query(
      'SELECT id, note FROM city_records WHERE closed AND id > :last ORDER BY id LIMIT 5000',
      { type: QueryTypes.SELECT, replacements: { last } }
    );
    if (!rows.length) break;
    last = rows[rows.length - 1].id;
    const read = rows.map((row) => ({ id: row.id, ...readNote(row.note, rules), marks: undefined }));
    await sequelize.query(
      `UPDATE city_records r SET reading = x.reading, agency = x.agency
         FROM jsonb_to_recordset(CAST(:read AS jsonb)) AS x(id int, reading text, agency text)
        WHERE r.id = x.id AND (r.reading, r.agency) IS DISTINCT FROM (x.reading, x.agency)`,
      { replacements: { read: JSON.stringify(read) } }
    );
    await new Promise((resolve) => { setImmediate(resolve); });
  }
  await refreshReasons({ high: await highRisk() });
};

module.exports = { READINGS, importFile, queueImport, importsDone, onImport, failInterrupted, rereadNotes, highRisk, isRandomPick };
