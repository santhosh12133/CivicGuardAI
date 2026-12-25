const { createHash } = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { QueryTypes, Transaction } = require('sequelize');
const { sequelize } = require('../models');
const { findPhoto } = require('../utils/photoStore');
const { photosInUse } = require('./photoUses');
const { noteRules } = require('./settings');
const { CSV_BOM, toCsvRow } = require('../utils/csv');
const audit = require('./audit');

// Everything the city needs to keep its records or take them to somebody else:
// tables as CSV, photos as JPEG, the rules as plain text.
//
// Each column is named here, so that a new one is never handed out by accident.
// What residents typed about themselves (names, email, phone) is not in it.

const photo = (column) => `substring(${column} from '[^/]+$')`;
const staffName = (column) => `(SELECT name FROM users WHERE users.id = ${column} AND users.role <> 'citizen')`;
const list = (column) => `(SELECT string_agg(x, '. ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${column}) = 'array' THEN ${column} END) AS x)`;
// A running trial is sealed: which list a place came from, and what was seen there, stays closed until its end.
const SEALED = "SELECT s.id FROM trial_sites s JOIN trials t ON t.id = s.trial_id WHERE t.status = 'running'";
const FINISHED = "SELECT id FROM trials WHERE status = 'finished'";

const TABLES = [
  ['issues', 'Reports: what, where, how it stands and who is responsible',
    `SELECT id, title, description, category, status, priority, due_date, address, latitude, longitude, created_at AS reported_at, resolved_at,
            support_count, ${staffName('assigned_to')} AS assigned_to, responsible_type, responsible_name, liable_until, risk, urgency,
            ${photo('photo_url')} AS photo, ${photo('resolved_photo_url')} AS repair_photo FROM issues ORDER BY created_at, id`],
  ['issue_timeline', 'What happened to each report, as citizens see it',
    `SELECT id, issue_id, created_at AS at, from_status, to_status, note, ${staffName('user_id')} AS staff, ${photo('photo_url')} AS photo FROM issue_updates ORDER BY created_at, id`],
  ['repair_visits', 'Planned and finished visits to repairs',
    `SELECT id, issue_id, kind, due_on, reason, repaired_at, result, note, checked_at, ${staffName('checked_by')} AS checked_by, distance_m, responsible_type, responsible_name,
            comparison->>'same_place' AS photo_same_place, comparison->>'changed_share' AS photo_changed_share, ${photo('photo_url')} AS photo FROM repair_checks ORDER BY due_on, id`],
  ['residents_answers', 'Is it really fixed? One line per answer, without the person',
    'SELECT issue_id, fixed, updated_at AS answered_at FROM repair_answers ORDER BY updated_at, issue_id'],
  ['agency_handovers', 'What was passed to another agency, and their answer',
    `SELECT h.id, h.issue_id, r.ref AS complaint, h.agency, h.reference AS their_number, h.sent_on, h.note, h.outcome, h.outcome_note, h.closed_at,
            ${staffName('h.created_by')} AS sent_by, ${photo('h.photo_url')} AS photo FROM handovers h LEFT JOIN city_records r ON r.id = h.record_id ORDER BY h.sent_on, h.id`],
  ['city_complaints', "Complaints from the city's own files, with how the closing note was read",
    `SELECT ref AS complaint, category, kind_text AS kind, ward, address, latitude, longitude, filed_on, closed, closed_on, note AS closing_note, reading, agency, contractor, job_code, liable_until,
            risk, ${list('risk_reasons')} AS risk_reasons, CASE WHEN id IN (SELECT record_id FROM trial_sites WHERE id IN (${SEALED})) THEN NULL ELSE check_reason END AS check_reason,
            resident_fixed, resident_on, handed_over, CASE WHEN id IN (SELECT record_id FROM trial_sites WHERE id IN (${SEALED})) THEN NULL ELSE visit_result END AS visit_result,
            decision, decision_reason, decided_at, ${staffName('decided_by')} AS decided_by, issue_id FROM city_records ORDER BY id`],
  ['city_complaint_visits', 'Visits to places from those files (not those of a running trial)',
    `SELECT v.id, r.ref AS complaint, v.visited_at, ${staffName('v.visited_by')} AS visited_by, v.result, v.note, v.photo_no, v.latitude, v.longitude, v.distance_m, v.second AS second_engineer,
            v.trial_site_id IS NOT NULL AS in_trial, ${photo('v.photo_url')} AS photo FROM site_visits v JOIN city_records r ON r.id = v.record_id
      WHERE v.trial_site_id IS NULL OR v.trial_site_id NOT IN (${SEALED}) ORDER BY v.visited_at, v.id`],
  ['contractor_works', 'Finished works: who made them and until when they are liable',
    'SELECT job_code, contractor, category, description, ward, address, latitude, longitude, completed_on, liable_until FROM works ORDER BY id'],
  ['places', 'Schools, hospitals and bus stops', 'SELECT kind, name, latitude, longitude FROM places ORDER BY id'],
  ['rain', 'Rain per day in mm', 'SELECT day, mm, source FROM rain_days ORDER BY day'],
  ['trials', 'Ward trials that are finished',
    `SELECT id, name, array_to_string(wards, '; ') AS wards, category, starts_on, working_days, ranked_sites, random_sites, second_sites, ranked_by, seal, sealed, finished_at, finish_reason,
            ${staffName('engineer_id')} AS engineer, ${staffName('second_engineer_id')} AS second_engineer FROM trials WHERE id IN (${FINISHED}) ORDER BY created_at, id`],
  ['trial_places', 'Their places', `SELECT s.trial_id, s.number, r.ref AS complaint, s.second AS second_engineer_too FROM trial_sites s JOIN city_records r ON r.id = s.record_id WHERE s.trial_id IN (${FINISHED}) ORDER BY s.trial_id, s.number`],
  ['trial_days', 'Their daily log', `SELECT trial_id, day, used, note, ${staffName('written_by')} AS written_by FROM trial_days WHERE trial_id IN (${FINISHED}) ORDER BY trial_id, day`],
  ['trial_faults', 'Their faults', `SELECT trial_id, day, what, fixed, day_lost, ${staffName('written_by')} AS written_by FROM trial_faults WHERE trial_id IN (${FINISHED}) ORDER BY trial_id, day, id`],
  ['city_files', 'Which files were read, and what was refused',
    `SELECT id, kind, filename, status, error, rows_read, added, updated, unchanged, skipped, refused, refused_reasons, created_at, ${staffName('created_by')} AS sent_by FROM city_imports ORDER BY created_at, id`],
  ['prediction_checks', 'Each month: what became of the repairs called likely to come back', 'SELECT month, closures, repeat_rate, top_rate, ok FROM risk_checks ORDER BY month'],
  ['restore_tests', 'Tests of the backups', 'SELECT created_at AS tested_at, backup, backup_at, ok, message, seconds FROM restore_tests ORDER BY id'],
  ['activity_log', 'Who did what in the portal', 'SELECT id, created_at AS at, actor_name AS who, action, target_type, target_id, target_label, details FROM audit_log ORDER BY created_at, id'],
];

const BATCH = 5000;
const cell = (value) => (value instanceof Date ? value.toISOString() : value !== null && typeof value === 'object' ? JSON.stringify(value) : value);

/** Writes one table in parts, so that a million rows need no memory. */
const writeTable = async ({ name, sql, dir, transaction }) => {
  const query = (text, type) => sequelize.query(text, { type, transaction });
  const file = await fs.open(path.join(dir, `${name}.csv`), 'w');
  let rows = 0;
  try {
    await query(`DECLARE ${name}_rows NO SCROLL CURSOR FOR ${sql}`, QueryTypes.RAW);
    for (;;) {
      const [batch, result] = await query(`FETCH ${BATCH} FROM ${name}_rows`, QueryTypes.RAW);
      if (!rows) await file.write(CSV_BOM + toCsvRow(result.fields.map((field) => field.name)));
      if (!batch.length) break;
      await file.write(batch.map((row) => toCsvRow(Object.values(row).map(cell))).join(''));
      rows += batch.length;
    }
    await query(`CLOSE ${name}_rows`, QueryTypes.RAW);
  } finally {
    await file.close();
  }
  return rows;
};

const sha256 = async (file) => {
  const hash = createHash('sha256');
  const handle = await fs.open(file);
  try {
    for await (const chunk of handle.createReadStream()) hash.update(chunk);
  } finally {
    await handle.close().catch(() => {});
  }
  return hash.digest('hex');
};

/**
 * Writes the copy into an empty folder. All tables are from the same moment.
 * @returns {Promise<{ rows: Record<string, number>, photos: number, missing: string[] }>}
 */
const writeOpenCopy = async ({ dir, log = () => {} }) => {
  await fs.mkdir(path.join(dir, 'photos'), { recursive: true });
  if ((await fs.readdir(dir)).length > 1 || (await fs.readdir(path.join(dir, 'photos'))).length) throw new Error(`${dir} is not empty`);

  const rows = {};
  await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async (transaction) => {
    for (const [name, , sql] of TABLES) {
      rows[name] = await writeTable({ name, sql, dir, transaction });
      log(`${name}.csv: ${rows[name]} rows`);
    }
  });
  await fs.writeFile(path.join(dir, 'note-rules.txt'), `${(await noteRules()).text.trim()}\n`);

  // Photos that belong to a running trial stay out, like its visits.
  const sealed = new Set((await sequelize.query(`SELECT ${photo('photo_url')} AS name FROM site_visits WHERE trial_site_id IN (${SEALED}) AND photo_url IS NOT NULL`, { type: QueryTypes.SELECT })).map((row) => row.name));
  const missing = [];
  let photos = 0;
  for (const name of [...(await photosInUse())].filter((item) => !sealed.has(item)).sort()) {
    const stored = await findPhoto(name);
    if (!stored) { missing.push(name); continue; }
    await fs.writeFile(path.join(dir, 'photos', name), stored.data);
    photos += 1;
  }
  log(`photos: ${photos}${missing.length ? `, ${missing.length} not found` : ''}`);

  const running = await sequelize.query("SELECT COUNT(*) AS n FROM trials WHERE status = 'running'", { type: QueryTypes.SELECT });
  await fs.writeFile(path.join(dir, 'README.txt'), [
    `CivicFix records, copied on ${new Date().toISOString()}.`, '',
    'All files open without CivicFix. The .csv files are tables (UTF-8, comma, first line names the columns): Excel, LibreOffice, Google Sheets, QGIS',
    'and every database read them. Times are UTC. Positions are WGS 84 latitude and longitude. A text that starts with = + - or @ has a \' in front,',
    'so that a spreadsheet does not run it.', '',
    ...TABLES.map(([name, what]) => `${`${name}.csv`.padEnd(28)}${what}: ${rows[name]} rows`),
    `${'note-rules.txt'.padEnd(28)}The rules for reading closing notes`,
    `${'photos/'.padEnd(28)}${photos} photos. The tables name the file.`,
    `${'SHA256SUMS'.padEnd(28)}To check that nothing changed on the way: sha256sum -c SHA256SUMS`, '',
    'Not included: accounts, passwords and contact details of residents, and which resident sent a report or an answer.',
    ...(Number(running[0].n) ? ['A ward trial is running. Its places and visits are sealed until it is finished, and not included.'] : []),
    ...(missing.length ? [`${missing.length} photos are named in the tables but were not found: ${missing.join(', ')}`] : []), '',
  ].join('\n'));

  const sums = [];
  const files = ['README.txt', 'note-rules.txt', ...TABLES.map(([name]) => `${name}.csv`), ...(await fs.readdir(path.join(dir, 'photos'))).sort().map((name) => `photos/${name}`)];
  for (const name of files) sums.push(`${await sha256(path.join(dir, name))}  ${name}`);
  await fs.writeFile(path.join(dir, 'SHA256SUMS'), `${sums.join('\n')}\n`);

  await audit.record(audit.ACTIONS.DATA_HANDED_OUT, { target: { type: 'data', id: 'all', label: 'All records' }, details: { rows, photos } });
  return { rows, photos, missing };
};

module.exports = { TABLES, writeOpenCopy };
