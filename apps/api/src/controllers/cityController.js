const fs = require('fs');
const { Op, QueryTypes, literal } = require('sequelize');
const {
  CityImport, CityRecord, Handover, Place, RainDay, RestoreTest, RiskCheck, SiteVisit, Trial, TrialSite, User, Work, sequelize,
} = require('../models');
const { CHECK_REASONS } = require('../models/CityRecord');
const { withUpload } = require('../middleware/upload');
const { PHOTO_NOT_PROCESSED, storeUpload } = require('../services/uploads');
const { HEAVY_RAIN_MM, LOOK_BACK_DAYS, REASON_ORDER, newestDay } = require('../services/checkList');
const { queueImport, rereadNotes } = require('../services/cityImports');
const { READINGS, RulesError, marksOf, parseRules, readNote } = require('../services/noteReader');
const { NOTE_RULES, noteRules, setSetting } = require('../services/settings');
const { draftCase } = require('../services/drafts');
const { planRainVisits, saveRain } = require('../services/rain');
const { rankWards } = require('../services/wards');
const { MIN_CHECKED, contractorScores, worksNear } = require('../services/contractors');
const { handoversOf } = require('../services/handovers');
const { damageLeft, recordSiteVisit, recordTarget, watchAgencyRepair } = require('../services/siteVisits');
const risk = require('../services/risk');
const { refreshUrgency, urgencyLater } = require('../services/urgency');
const helper = require('../services/helper');
const audit = require('../services/audit');
const { CSV_BOM, toCsvRow } = require('../utils/csv');
const { Refusal, handle } = require('../utils/requests');
const { forLog } = require('../config/logger');

// ---------------------------------------------------------------- files

const serializeImport = (job) => {
  const { refused_rows: rows, ...rest } = job.toJSON();
  return { ...rest, has_refused_rows: Boolean(rows?.length), creator: job.creator ? { id: job.creator.id, name: job.creator.name } : null };
};

// POST /api/city/imports: a CSV file, read in the background
const startImport = async (req, res, next) => {
  let queued = false;
  try {
    if (!req.file) throw new Refusal(400, 'Choose a CSV file.');
    const { kind } = req.query;
    const placeKind = req.query.place_kind || null;
    const job = await sequelize.transaction(async (transaction) => {
      const created = await CityImport.create(
        { kind, filename: req.file.originalname.slice(0, 200), created_by: req.user.userId }, { transaction }
      );
      await audit.record(audit.ACTIONS.CITY_FILE_READ, {
        actorId: req.user.userId, target: { type: 'city_import', id: created.id, label: created.filename }, details: { kind }, transaction,
      });
      return created;
    });
    queued = true;
    queueImport(job, req.file.path, { placeKind });
    return res.status(202).json(serializeImport(job));
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.refusal).json({ message: error.message });
    return next(error);
  } finally {
    if (!queued && req.file) await fs.promises.rm(req.file.path, { force: true });
  }
};

const creator = { model: User, as: 'creator', attributes: ['id', 'name'] };
const listImports = handle(async (req, res) => {
  const rows = await CityImport.findAll({ include: [creator], attributes: { exclude: ['refused_rows'] }, order: [['created_at', 'DESC']], limit: 20 });
  return res.json(rows.map((job) => ({ ...serializeImport(job), has_refused_rows: job.refused > 0 && job.status === 'done' })));
});
const getImport = handle(async (req, res) => {
  const job = await CityImport.findByPk(req.params.id, { include: [creator] });
  if (!job) throw new Refusal(404, 'File not found');
  return res.json(serializeImport(job));
});
// DELETE /api/city/imports/:id: a file sent by mistake. What people have worked on since stays.
const UNTOUCHED = `visited_at IS NULL AND decision IS NULL AND handed_over IS NULL AND issue_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM trial_sites s WHERE s.record_id = city_records.id) AND NOT EXISTS (SELECT 1 FROM handovers h WHERE h.record_id = city_records.id)`;
const removeImport = handle(async (req, res) => {
  const result = await sequelize.transaction(async (transaction) => {
    const job = await CityImport.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!job) throw new Refusal(404, 'File not found');
    if (!['complaints', 'works', 'places'].includes(job.kind)) throw new Refusal(409, 'This kind of file can not be taken back. Send a corrected one instead.');
    if (['waiting', 'running'].includes(job.status)) throw new Refusal(409, 'The file is still being read.');
    if (job.status === 'removed') throw new Refusal(409, 'This file was taken back before.');
    const options = { type: QueryTypes.SELECT, replacements: { id: job.id } };
    const table = { complaints: 'city_records', works: 'works', places: 'places' }[job.kind];
    const [{ n: removed }] = await sequelize.query(
      `WITH gone AS (DELETE FROM ${table} WHERE import_id = :id ${job.kind === 'complaints' ? `AND ${UNTOUCHED}` : ''} RETURNING 1) SELECT COUNT(*) AS n FROM gone`, { ...options, transaction }
    );
    const [{ n: kept }] = await sequelize.query(`SELECT COUNT(*) AS n FROM ${table} WHERE import_id = :id`, { ...options, transaction });
    await job.update({ status: 'removed' }, { transaction });
    const counts = { removed: Number(removed), kept: Number(kept) };
    await audit.record(audit.ACTIONS.CITY_FILE_REMOVED, {
      actorId: req.user.userId, target: { type: 'city_import', id: job.id, label: job.filename }, details: { kind: job.kind, ...counts }, transaction,
    });
    return { kind: job.kind, ...counts };
  });
  if (result.kind === 'places') await refreshUrgency();
  return res.json({ removed: result.removed, kept: result.kept });
});
/** The refused rows as a CSV file, to correct them at the source. */
const refusedRows = handle(async (req, res) => {
  const job = await CityImport.findByPk(req.params.id);
  if (!job) throw new Refusal(404, 'File not found');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="refused-rows.csv"');
  return res.send(CSV_BOM + toCsvRow(['Line', 'Number', 'Why']) + job.refused_rows.map((row) => toCsvRow([row.line, row.ref, row.reason])).join(''));
});

// ---------------------------------------------------------------- the list to check

const WAITING = { check_reason: { [Op.ne]: null }, visited_at: null, decision: null, handed_over: null };
const recent = async () => {
  const day = await newestDay();
  return day ? new Date(Date.parse(day) - LOOK_BACK_DAYS * 86_400_000).toISOString().slice(0, 10) : null;
};

const serializeRecord = (record) => ({
  id: record.id, ref: record.ref, category: record.category, kind_text: record.kind_text, ward: record.ward, address: record.address,
  latitude: record.latitude === null ? null : Number(record.latitude), longitude: record.longitude === null ? null : Number(record.longitude),
  filed_on: record.filed_on, closed: record.closed, closed_on: record.closed_on, note: record.note, reading: record.reading, agency: record.agency,
  risk: record.risk, risk_reasons: record.risk_reasons, check_reason: record.check_reason,
  contractor: record.contractor, job_code: record.job_code, liable_until: record.liable_until,
  resident_fixed: record.resident_fixed, resident_on: record.resident_on, handed_over: record.handed_over,
  visited_at: record.visited_at, visit_result: record.visit_result, issue_id: record.issue_id,
  decision: record.decision, decision_reason: record.decision_reason, decided_at: record.decided_at,
  decided_by: record.decider ? { id: record.decider.id, name: record.decider.name } : null,
});

// Places in a running trial are left out: which of them are on this list would break its seal.
const notInTrial = literal(`NOT EXISTS (SELECT 1 FROM trial_sites s JOIN trials t ON t.id = s.trial_id WHERE s.record_id = "CityRecord"."id" AND t.status = 'running')`);

/** The filters of the list, the same for the page and for the spreadsheet. */
const listOptions = async ({ list = 'waiting', reason, category, ward, q }) => {
  const where = { [Op.and]: [notInTrial] };
  if (list === 'waiting') Object.assign(where, WAITING, { filed_on: { [Op.gt]: await recent() } });
  if (list === 'agency') where.handed_over = 'open';
  if (list === 'handled') where[Op.or] = [{ visited_at: { [Op.ne]: null } }, { decision: { [Op.ne]: null } }, { handed_over: 'confirmed' }];
  if (reason) where.check_reason = reason;
  if (category) where.category = category;
  if (ward) where.ward = { [Op.iLike]: ward.replace(/[\\%_]/g, '\\$&') };
  if (q) {
    const like = { [Op.iLike]: `%${q.replace(/[\\%_]/g, '\\$&')}%` };
    where[Op.and].push({ [Op.or]: [{ ref: q.trim() }, { note: like }, { address: like }] });
  }
  const order = ['handled', 'agency'].includes(list)
    ? [['updated_at', 'DESC'], ['id', 'DESC']]
    : [[literal(REASON_ORDER.replaceAll('r.check_reason', '"CityRecord"."check_reason"')), 'ASC'], [literal('risk'), 'DESC NULLS LAST'], ['filed_on', 'DESC'], ['id', 'DESC']];
  return { where, order };
};

const listRecords = handle(async (req, res) => {
  const { rows, count } = await CityRecord.findAndCountAll({
    ...(await listOptions(req.query)), limit: Number(req.query.limit || 20), offset: Number(req.query.offset || 0),
  });
  res.set('X-Total-Count', String(count));
  return res.json(rows.map(serializeRecord));
});

const MAX_EXPORT = 5000;
const EXPORT_COLUMNS = [
  ['Complaint', (r) => r.ref], ['Why', (r) => REASON_TEXT[r.check_reason] || ''], ['Kind', (r) => r.kind_text || r.category], ['Ward', (r) => r.ward], ['Place', (r) => r.address],
  ['Latitude', (r) => r.latitude], ['Longitude', (r) => r.longitude], ['Reported', (r) => r.filed_on], ['Closed', (r) => r.closed_on], ['Closing note', (r) => r.note],
  ['Agency', (r) => r.agency], ['Likely to come back', (r) => (r.risk === null ? '' : `${Math.round(r.risk * 100)}%`)], ['Because', (r) => (r.risk_reasons || []).join('. ')],
  ['Contractor', (r) => r.contractor], ['Job code', (r) => r.job_code], ['Liable until', (r) => r.liable_until], ['Visit', (r) => r.visit_result], ['Message', (r) => r.decision],
];
const REASON_TEXT = {
  resident: 'A resident says it is not fixed', still_to_do: 'Work still to do', other_agency: 'Passed to another agency', cannot_act: 'Nobody could act', no_detail: 'No detail',
  high_risk: 'Likely to come back', heavy_rain: 'Heavy rain since the complaint', random: 'Random check',
};
// GET /api/city/records.csv: the list as a spreadsheet, for the officer or a crew. Recorded like every export.
const exportRecords = handle(async (req, res) => {
  const rows = await CityRecord.findAll({ ...(await listOptions(req.query)), limit: MAX_EXPORT });
  await audit.record(audit.ACTIONS.CITY_EXPORTED, {
    actorId: req.user.userId, target: { type: 'city_records', id: 'list', label: 'City records' }, details: { rows: rows.length, filters: req.query },
  });
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="places-to-check-${new Date().toISOString().slice(0, 10)}.csv"` });
  return res.send(CSV_BOM + toCsvRow(EXPORT_COLUMNS.map(([name]) => name)) + rows.map((row) => toCsvRow(EXPORT_COLUMNS.map(([, value]) => value(row)))).join(''));
});

// GET /api/city/summary: numbers for the page and the menu
const summary = handle(async (req, res) => {
  const from = await recent();
  const [reasons, [totals], wards, readings] = await Promise.all([
    from
      ? sequelize.query(
          `SELECT check_reason AS reason, COUNT(*) AS n FROM city_records
            WHERE check_reason IS NOT NULL AND visited_at IS NULL AND decision IS NULL AND handed_over IS NULL AND filed_on > :from GROUP BY 1`,
          { type: QueryTypes.SELECT, replacements: { from } }
        )
      : [],
    sequelize.query(
      `SELECT COUNT(*) AS records, COUNT(*) FILTER (WHERE closed) AS closed, COUNT(latitude) AS placed, COUNT(closed_on) AS dated,
              MIN(filed_on) AS first, MAX(filed_on) AS last, COUNT(*) FILTER (WHERE visited_at IS NOT NULL) AS visited,
              COUNT(*) FILTER (WHERE visit_result = 'damage') AS damage, COUNT(*) FILTER (WHERE handed_over = 'open') AS with_agencies FROM city_records`,
      { type: QueryTypes.SELECT }
    ),
    from
      ? sequelize.query('SELECT mode() WITHIN GROUP (ORDER BY ward) AS ward FROM city_records WHERE ward IS NOT NULL AND filed_on > :from GROUP BY lower(ward) ORDER BY 1',
          { type: QueryTypes.SELECT, replacements: { from } })
      : [],
    sequelize.query('SELECT reading, COUNT(*) AS n FROM city_records WHERE closed GROUP BY 1', { type: QueryTypes.SELECT }),
  ]);
  const byReason = Object.fromEntries(CHECK_REASONS.map((reason) => [reason, Number(reasons.find((row) => row.reason === reason)?.n || 0)]));
  return res.json({
    waiting: Object.values(byReason).reduce((sum, n) => sum + n, 0), by_reason: byReason,
    records: Number(totals.records), closed: Number(totals.closed), with_position: Number(totals.placed), with_closing_date: Number(totals.dated),
    first: totals.first, last: totals.last, visited: Number(totals.visited), damage_found: Number(totals.damage), with_agencies: Number(totals.with_agencies),
    readings: Object.fromEntries(Object.keys(READINGS).map((id) => [id, Number(readings.find((row) => row.reading === id)?.n || 0)])),
    wards: wards.map((row) => row.ward), heavy_rain_mm: HEAVY_RAIN_MM,
  });
});

const findRecord = async (id, options) => {
  const record = await CityRecord.findByPk(id, options);
  if (!record) throw new Refusal(404, 'Complaint not found');
  return record;
};
const inRunningTrial = (recordId, transaction) =>
  TrialSite.count({ where: { record_id: recordId }, include: [{ model: Trial, as: 'trial', where: { status: 'running' }, required: true }], transaction });

const heaviestRain = async (record) =>
  RainDay.findOne({ where: { mm: { [Op.gte]: HEAVY_RAIN_MM }, day: { [Op.gt]: record.closed_on || record.filed_on } }, order: [['day', 'DESC']] });

/** Repairs of the same kind at the same spot in the two years before this complaint. */
const earlierClosures = (record) =>
  record.latitude === null
    ? []
    : sequelize.query(
        `SELECT id, ref, filed_on, closed_on, contractor, CAST(:filed AS date) - COALESCE(closed_on, filed_on) AS days_before FROM city_records
          WHERE id <> :id AND category = :category AND closed AND COALESCE(closed_on, filed_on) BETWEEN CAST(:filed AS date) - 730 AND CAST(:filed AS date)
            AND latitude BETWEEN :latitude - 0.00045 AND :latitude + 0.00045 AND longitude BETWEEN :longitude - 0.00045 AND :longitude + 0.00045
          ORDER BY COALESCE(closed_on, filed_on) DESC LIMIT 5`,
        { type: QueryTypes.SELECT, replacements: { id: record.id, category: record.category, filed: record.filed_on, latitude: Number(record.latitude), longitude: Number(record.longitude) } }
      );

const recordDetail = async (id) => {
  const record = await findRecord(id, {
    include: [
      { model: User, as: 'decider', attributes: ['id', 'name'] },
      { model: SiteVisit, as: 'visits', include: [{ model: User, as: 'visitor', attributes: ['id', 'name'] }], separate: true, order: [['visited_at', 'DESC']] },
    ],
  });
  if (await inRunningTrial(record.id)) throw new Refusal(409, 'This place is part of a running trial. Its details are sealed until the trial is finished.');
  const { rules } = await noteRules();
  const rain = record.check_reason === 'heavy_rain' ? await heaviestRain(record) : null;
  const marks = record.note ? marksOf(record.note, rules) : [];
  return {
    ...serializeRecord(record),
    marks,
    drafts: record.check_reason ? { en: draftCase(record, { rain, lang: 'en' }), kn: draftCase(record, { rain, lang: 'kn' }) } : null,
    works: await worksNear({ latitude: record.latitude, longitude: record.longitude, jobCode: record.job_code, category: record.category }),
    earlier_closures: await earlierClosures(record),
    handovers: await handoversOf({ record_id: record.id }),
    visits: record.visits.map((visit) => ({
      id: visit.id, result: visit.result, note: visit.note, photo_url: visit.photo_url, photo_no: visit.photo_no, distance_m: visit.distance_m,
      visited_at: visit.visited_at, visited_by: visit.visitor ? { id: visit.visitor.id, name: visit.visitor.name } : null,
    })),
  };
};
const getRecord = handle(async (req, res) => res.json(await recordDetail(req.params.id)));

// POST /api/city/records/:id/decision { decision, reason, text, lang }: nothing leaves without a person's yes
const decide = handle(async (req, res) => {
  const { decision, lang = 'en' } = req.body;
  const reason = (req.body.reason || '').trim();
  const text = (req.body.text || '').trim();
  if (decision === 'rejected' && !reason) throw new Refusal(400, 'Say why the draft is rejected.');
  if (decision === 'approved' && !text) throw new Refusal(400, 'The message is empty.');
  await sequelize.transaction(async (transaction) => {
    const record = await findRecord(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (await inRunningTrial(record.id, transaction)) throw new Refusal(409, 'This place is part of a running trial.');
    if (record.decision) throw new Refusal(409, 'Someone has already decided about this complaint.');
    await record.update({ decision, decision_reason: reason || null, decided_by: req.user.userId, decided_at: new Date() }, { transaction });
    await audit.record(decision === 'approved' ? audit.ACTIONS.CITY_DRAFT_APPROVED : audit.ACTIONS.CITY_DRAFT_REJECTED, {
      actorId: req.user.userId, target: recordTarget(record), details: { reason: reason || null, lang, ...(decision === 'approved' && { text }) }, transaction,
    });
  });
  return res.json(await recordDetail(req.params.id));
});

// GET /api/city/records/:id/place: for the person who goes there. It does not
// say why the place was chosen, so that they only write what they see.
const getPlace = handle(async (req, res) => {
  const record = await findRecord(req.params.id);
  return res.json({
    id: record.id, category: record.category, kind_text: record.kind_text, ward: record.ward, address: record.address,
    latitude: record.latitude === null ? null : Number(record.latitude), longitude: record.longitude === null ? null : Number(record.longitude),
    visited: Boolean(record.visited_at),
  });
});

// ---------------------------------------------------------------- passing a complaint to another agency

const words = (value) => (value || '').trim().replace(/\s+/g, ' ') || null;
const openHandover = async (record, transaction) => {
  const handover = await Handover.findOne({ where: { record_id: record.id, outcome: null }, transaction });
  if (!handover) throw new Refusal(409, 'This complaint is not with another agency.');
  return handover;
};
/** Locks the complaint, does the work and answers with it. */
const withRecord = (work) => handle(async (req, res) => {
  const photoUrl = await storePhoto(req);
  const status = await sequelize.transaction(async (transaction) => {
    const record = await findRecord(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (await inRunningTrial(record.id, transaction)) throw new Refusal(409, 'This place is part of a running trial.');
    const [action, details, answer = 200] = await work({ req, record, photoUrl, transaction });
    await audit.record(action, { actorId: req.user.userId, target: recordTarget(record), details, transaction });
    return answer;
  });
  req.photoInUse = Boolean(photoUrl);
  const detail = await recordDetail(req.params.id);
  if (detail.issue_id) await urgencyLater(detail.issue_id);
  return res.status(status).json(detail);
});

// POST /api/city/records/:id/handover { agency, reference, note, sent_on }: no new complaint is needed
const handOverRecord = withRecord(async ({ req, record, transaction }) => {
  if (record.handed_over === 'open') throw new Refusal(409, 'Another agency already has this complaint.');
  if (record.issue_id) throw new Refusal(409, 'An issue was opened for this place. Pass that on instead.');
  const today = new Date().toISOString().slice(0, 10);
  const sentOn = req.body.sent_on || today;
  if (sentOn > today) throw new Refusal(400, 'The day it was sent can not be in the future.');
  const details = { agency: words(req.body.agency), reference: words(req.body.reference), sent_on: sentOn };
  await Handover.create({ record_id: record.id, ...details, note: words(req.body.note), created_by: req.user.userId }, { transaction });
  await record.update({ handed_over: 'open' }, { transaction });
  return [audit.ACTIONS.HANDED_OVER, details, 201];
});
const updateRecordHandover = withRecord(async ({ req, record, transaction }) => {
  const handover = await openHandover(record, transaction);
  const change = {};
  for (const field of ['reference', 'note']) if (req.body[field] !== undefined) change[field] = words(req.body[field]);
  await handover.update(change, { transaction });
  return [audit.ACTIONS.HANDOVER_UPDATED, { agency: handover.agency, ...change }];
});
const confirmRecordHandover = withUpload(withRecord(async ({ req, record, photoUrl, transaction }) => {
  if (!photoUrl) throw new Refusal(400, 'Add the photo that shows the finished repair.');
  const handover = await openHandover(record, transaction);
  await handover.update({ outcome: 'confirmed', outcome_note: words(req.body.note), photo_url: photoUrl, closed_by: req.user.userId, closed_at: new Date() }, { transaction });
  await record.update({ handed_over: 'confirmed' }, { transaction });
  await watchAgencyRepair({ record, handover, photoUrl, userId: req.user.userId, transaction });
  return [audit.ACTIONS.HANDOVER_CONFIRMED, { agency: handover.agency, reference: handover.reference }];
}));
const returnRecordHandover = withRecord(async ({ req, record, transaction }) => {
  const handover = await openHandover(record, transaction);
  await handover.update({ outcome: 'returned', outcome_note: words(req.body.note), closed_by: req.user.userId, closed_at: new Date() }, { transaction });
  await record.update({ handed_over: null }, { transaction }); // back on the list
  await damageLeft({ record, notBy: handover.agency, userId: req.user.userId, transaction });
  return [audit.ACTIONS.HANDOVER_RETURNED, { agency: handover.agency, note: words(req.body.note) }];
});

/** Reads and checks what the visitor filled in. */
const seenOnSite = (req) => {
  const { result } = req.body;
  const position = req.body.latitude !== undefined && req.body.latitude !== '';
  if ((result === 'damage' || result === 'no_damage') && !req.file) throw new Refusal(400, 'Add a photo of the place as it is now.');
  return {
    result, note: (req.body.note || '').trim() || null, photoNo: (req.body.photo_no || '').trim() || null, clientRef: req.body.client_ref || null,
    latitude: position ? Number(req.body.latitude) : null, longitude: position ? Number(req.body.longitude) : null,
  };
};
const storePhoto = async (req) => {
  if (!req.file) return null;
  const stored = await storeUpload(req);
  if (!stored) throw new Refusal(400, PHOTO_NOT_PROCESSED);
  return stored.url;
};

// POST /api/city/records/:id/visits
const visitRecord = withUpload(handle(async (req, res) => {
  const seen = seenOnSite(req);
  if (seen.clientRef && (await SiteVisit.count({ where: { client_ref: seen.clientRef } }))) return res.json(await recordDetail(req.params.id));
  const record = await findRecord(req.params.id);
  if (await inRunningTrial(record.id)) throw new Refusal(409, 'This place is part of a running trial. Record the visit there.');
  if (seen.result === 'damage' && seen.latitude === null && record.latitude === null) {
    throw new Refusal(400, 'The file has no position for this complaint. Add yours, so that the damage can be found again.');
  }
  const photoUrl = await storePhoto(req);
  await sequelize.transaction(async (transaction) => {
    await record.reload({ transaction, lock: transaction.LOCK.UPDATE });
    await recordSiteVisit({ record, seen, photoUrl, userId: req.user.userId, transaction });
  });
  req.photoInUse = Boolean(photoUrl);
  const detail = await recordDetail(req.params.id);
  if (detail.issue_id) await urgencyLater(detail.issue_id);
  return res.status(201).json(detail);
}));

// ---------------------------------------------------------------- rules for closing notes

const getRules = handle(async (req, res) => {
  const { text, own } = await noteRules();
  return res.json({ text, own });
});
const saveRules = handle(async (req, res) => {
  const text = req.body.text.trim();
  let rules = null;
  if (text) {
    try {
      rules = parseRules(text);
    } catch (error) {
      if (error instanceof RulesError) return res.status(400).json({ message: error.message, line: error.line });
      throw error;
    }
  }
  await sequelize.transaction(async (transaction) => {
    await setSetting(NOTE_RULES, { text: text || null }, { userId: req.user.userId, transaction });
    await audit.record(audit.ACTIONS.NOTE_RULES_CHANGED, {
      actorId: req.user.userId, target: { type: 'settings', id: NOTE_RULES, label: 'Rules for closing notes' }, details: { reset: !rules, characters: text.length }, transaction,
    });
  });
  rereadNotes().catch((error) => console.error('Could not read the notes again:', forLog(error)));
  return res.json({ ...(await noteRules()), rules: undefined });
});
/** Tries a note, with the rules in use or with ones that are not saved yet. */
const tryNote = handle(async (req, res) => {
  let { rules } = await noteRules();
  if (req.body.rules) {
    try {
      rules = parseRules(req.body.rules);
    } catch (error) {
      if (error instanceof RulesError) return res.status(400).json({ message: error.message, line: error.line });
      throw error;
    }
  }
  return res.json({ ...readNote(req.body.note, rules), marks: marksOf(req.body.note, rules) });
});

// ---------------------------------------------------------------- rain and places

const listRain = handle(async (req, res) => {
  const [days, places, works] = await Promise.all([
    RainDay.findAll({ order: [['day', 'DESC']], limit: 60 }),
    Place.findAll({ attributes: ['kind', [sequelize.fn('COUNT', '*'), 'n']], group: ['kind'], raw: true }),
    Work.count(),
  ]);
  return res.json({
    heavy_from_mm: HEAVY_RAIN_MM, automatic: Boolean(process.env.RAIN_URL), days,
    places: Object.fromEntries(places.map((row) => [row.kind, Number(row.n)])), works,
  });
});
const addRain = handle(async (req, res) => {
  const { day } = req.body;
  if (day > new Date().toISOString().slice(0, 10)) throw new Refusal(400, 'This day has not come yet.');
  const saved = await saveRain({ day, mm: Number(req.body.mm), source: 'staff' });
  await audit.record(audit.ACTIONS.RAIN_RECORDED, { actorId: req.user.userId, target: { type: 'rain', id: day, label: day }, details: { mm: saved.mm } });
  const planned = await planRainVisits();
  // Closed complaints from the city's files that are on the list because of rain.
  const listed = await CityRecord.count({ where: { ...WAITING, check_reason: 'heavy_rain' } });
  return res.status(201).json({ day: saved.day, mm: saved.mm, planned, listed });
});

// ---------------------------------------------------------------- wards, contractors, prediction

const getWards = handle(async (req, res) => res.json(await rankWards({ category: req.query.category || null })));
const getContractors = handle(async (req, res) => res.json({ minimum: MIN_CHECKED, contractors: await contractorScores() }));
const getWorks = handle(async (req, res) =>
  res.json(await worksNear({ latitude: req.query.latitude, longitude: req.query.longitude, category: req.query.category || null })));

const getRisk = handle(async (req, res) => {
  const [model, job, checks] = await Promise.all([risk.currentModel(), risk.jobState(), RiskCheck.findAll({ order: [['month', 'DESC']], limit: 12 })]);
  return res.json({
    available: helper.isSetUp(), job, checks,
    model: model && { id: model.id, created_at: model.created_at, metrics: model.metrics, paused_at: model.paused_at, paused_reason: model.paused_reason },
  });
});
const learnRisk = handle(async (req, res) => {
  if (!helper.isSetUp()) throw new Refusal(503, 'The helper service is not set up on this server.');
  await audit.record(audit.ACTIONS.RISK_LEARNED, { actorId: req.user.userId, target: { type: 'risk_model', id: 'new', label: 'Repeat risk' } });
  risk.learn({ userId: req.user.userId });
  return res.status(202).json({ message: 'Learning from the records. This takes some minutes.' });
});

const listRestoreTests = handle(async (req, res) => res.json(await RestoreTest.findAll({ order: [['created_at', 'DESC']], limit: 12 })));

module.exports = {
  startImport, listImports, getImport, removeImport, refusedRows, listRecords, exportRecords, summary, getRecord, getPlace, decide, visitRecord,
  handOverRecord, updateRecordHandover, confirmRecordHandover, returnRecordHandover,
  getRules, saveRules, tryNote, listRain, addRain, getWards, getContractors, getWorks, getRisk, learnRisk, listRestoreTests,
  seenOnSite, storePhoto,
};
