const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const { CityRecord, SiteVisit, Trial, TrialDay, TrialFault, TrialSite, User, sequelize } = require('../models');
const { RAIN_CATEGORIES, REASON_ORDER } = require('./checkList');
const { Refusal } = require('../utils/requests');

// A fair trial in the wards of one office. Half of the sites come from the top
// of CivicFix's list, half are picked at random from the same closed
// complaints. The engineers get one mixed list and are not told which is which.
//
// Nobody can change the lists afterwards: the seal (a SHA-256 sum) of what each
// site is, with a secret number, is shown from the first day. At the end the
// sealed text is given out, and anyone can work out the sum again.

const CLOSED_BEFORE_DAYS = 90; // both lists: old enough for a bad repair to show
const PASS = {
  daysUsed: 0.8, // of the working days
  clearSites: 50 / 60, // of the sites: an answer, a position and a photo
  secondAgrees: 0.8, // of the sites that both engineers could judge
};

const shuffled = (items) => {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

/** Which closed complaints may be in a trial, best first when `ranked`. */
const candidates = async ({ wards, category, limit, except = [], ranked, byRisk, transaction }) => {
  const order = !ranked
    ? 'random()'
    : byRisk
      ? 'r.risk DESC NULLS LAST, r.id'
      : `(r.check_reason IS NULL OR r.check_reason = 'random'), ${REASON_ORDER}, earlier DESC, r.id`;
  return sequelize.query(
    `SELECT r.id${ranked && !byRisk ? `, (SELECT COUNT(*) FROM city_records o WHERE o.id <> r.id AND o.category = r.category AND r.latitude IS NOT NULL
              AND o.latitude BETWEEN r.latitude - 0.00045 AND r.latitude + 0.00045 AND o.longitude BETWEEN r.longitude - 0.00045 AND r.longitude + 0.00045
              AND o.filed_on BETWEEN r.filed_on - 365 AND r.filed_on) AS earlier` : ''}
       FROM city_records r
      WHERE r.closed AND r.visited_at IS NULL AND COALESCE(r.closed_on, r.filed_on) <= CURRENT_DATE - ${CLOSED_BEFORE_DAYS}
        AND COALESCE(r.closed_on, r.filed_on) > (SELECT MAX(filed_on) FROM city_records) - 730
        AND (r.latitude IS NOT NULL OR r.address IS NOT NULL)
        ${category ? 'AND r.category = :category' : `AND r.category IN (${RAIN_CATEGORIES.map((id) => `'${id}'`).join(', ')}, 'streetlight')`}
        ${wards.length ? 'AND lower(r.ward) IN (:wards)' : ''}
        ${except.length ? 'AND r.id NOT IN (:except)' : ''}
        AND NOT EXISTS (SELECT 1 FROM trial_sites s WHERE s.record_id = r.id)
      ORDER BY ${order} LIMIT :limit`,
    { type: QueryTypes.SELECT, replacements: { category, wards: wards.map((ward) => ward.toLowerCase()), except, limit }, transaction }
  );
};

const seal = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

const startTrial = async ({ name, wards, category, startsOn, workingDays, ranked, random, second, engineerId, secondEngineerId, byRisk, userId, transaction }) => {
  if (engineerId && engineerId === secondEngineerId) throw new Refusal(400, 'The second engineer must be somebody else.');
  const options = { wards, category, transaction };
  const first = await candidates({ ...options, limit: ranked, ranked: true, byRisk });
  const others = await candidates({ ...options, limit: random, except: first.map((row) => row.id), ranked: false });
  if (first.length < ranked || others.length < random) {
    throw new Refusal(409, `Not enough places: ${first.length + others.length} of ${ranked + random}. A place needs a position or an address, and must have been closed at least ${CLOSED_BEFORE_DAYS} days ago. Choose more wards, or smaller lists.`);
  }
  const mixed = shuffled([...first.map((row) => ({ id: row.id, list: 'ranked' })), ...others.map((row) => ({ id: row.id, list: 'random' }))]);
  const again = new Set(shuffled(mixed.map((_, index) => index)).slice(0, second));
  const records = new Map((await CityRecord.findAll({ where: { id: mixed.map((site) => site.id) }, attributes: ['id', 'ref'], transaction })).map((row) => [row.id, row.ref]));
  const sealed = [`CivicFix trial "${name}", secret ${crypto.randomBytes(16).toString('hex')}`, ...mixed.map((site, index) => `${index + 1};${records.get(site.id)};${site.list}`)].join('\n');

  const trial = await Trial.create(
    {
      name, wards, category, starts_on: startsOn, working_days: workingDays, ranked_sites: ranked, random_sites: random, second_sites: second,
      engineer_id: engineerId, second_engineer_id: secondEngineerId, ranked_by: byRisk ? 'risk' : 'notes', seal: seal(sealed), sealed, created_by: userId,
    },
    { transaction }
  );
  await TrialSite.bulkCreate(mixed.map((site, index) => ({ trial_id: trial.id, number: index + 1, record_id: site.id, second: again.has(index) })), { transaction });
  return trial;
};

// ---------------------------------------------------------------- what came out

const listsOf = (sealed) => new Map(sealed.split('\n').slice(1).map((line) => { const [number, , list] = line.split(';'); return [Number(number), list]; }));
const isClear = (visit) => Boolean(visit && ['damage', 'no_damage'].includes(visit.result) && visit.latitude !== null && visit.photo_url);

/** Pure: the numbers and the pass marks from the sites, their visits, the days and the faults. */
const summarise = ({ trial, sites, days, faults, sent }) => {
  const first = sites.map((site) => ({ site, visit: site.visits.find((visit) => !visit.second) || null }));
  const visited = first.filter(({ visit }) => visit);
  const clear = visited.filter(({ visit }) => isClear(visit)).length;
  const daysUsed = days.filter((day) => day.used).length;
  const daysLost = new Set(faults.filter((fault) => fault.day_lost).map((fault) => fault.day)).size;
  const pairs = sites
    .filter((site) => site.second)
    .map((site) => [site.visits.find((visit) => !visit.second), site.visits.find((visit) => visit.second)])
    .filter(([one, two]) => one && two && [one, two].every((visit) => ['damage', 'no_damage'].includes(visit.result)));
  const agree = pairs.filter(([one, two]) => one.result === two.result).length;
  const marks = [
    { id: 'days_used', text: 'CivicFix was used on the working days', needed: Math.ceil(PASS.daysUsed * trial.working_days), of: trial.working_days, reached: daysUsed },
    { id: 'clear_sites', text: 'Sites with a clear answer, a position and a photo', needed: Math.ceil(PASS.clearSites * sites.length - 1e-9), of: sites.length, reached: clear },
    { id: 'days_lost', text: 'Working days lost to a fault', needed: 0, of: trial.working_days, reached: daysLost, most: true },
    { id: 'second_agrees', text: 'Repeated visits with the same answer', needed: Math.ceil(PASS.secondAgrees * pairs.length - 1e-9), of: pairs.length, reached: agree },
    { id: 'sent_on', text: 'Failed repairs sent to the contractor, the agency or the city crew', needed: 1, of: null, reached: sent },
  ].map((mark) => ({ ...mark, passed: mark.most ? mark.reached <= mark.needed : mark.reached >= mark.needed && (mark.of === null || mark.of > 0) }));
  return {
    sites: sites.length, visited: visited.length, clear, marks, passed: marks.every((mark) => mark.passed),
    second: { planned: sites.filter((site) => site.second).length, visited: sites.filter((site) => site.visits.some((visit) => visit.second)).length, judged: pairs.length, agree },
    results: Object.fromEntries(['damage', 'no_damage', 'cannot_tell', 'site_not_found'].map((result) => [result, visited.filter(({ visit }) => visit.result === result).length])),
  };
};

/** Pure: failed repairs in each list, only once the seal is broken. */
const compareLists = ({ sites, sealed }) => {
  const lists = listsOf(sealed);
  const result = {};
  for (const list of ['ranked', 'random']) {
    const judged = sites.filter((site) => lists.get(site.number) === list).map((site) => site.visits.find((visit) => !visit.second)).filter((visit) => visit && ['damage', 'no_damage'].includes(visit.result));
    const failed = judged.filter((visit) => visit.result === 'damage').length;
    result[list] = { judged: judged.length, failed, per_100: judged.length ? Math.round((1000 * failed) / judged.length) / 10 : null };
  }
  const { ranked, random } = result;
  return {
    ...result,
    more_per_100: ranked.per_100 === null || random.per_100 === null ? null : Math.round((ranked.per_100 - random.per_100) * 10) / 10,
    // How often chance alone would give at least this difference (Fisher's exact test, one side).
    by_chance: ranked.judged && random.judged ? chanceOf(ranked.failed, ranked.judged, random.failed, random.judged) : null,
  };
};

const logFactorials = [0];
const logFactorial = (n) => { while (logFactorials.length <= n) logFactorials.push(logFactorials[logFactorials.length - 1] + Math.log(logFactorials.length)); return logFactorials[n]; };
const logChoose = (n, k) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);
const chanceOf = (failedA, a, failedB, b) => {
  const failed = failedA + failedB;
  let sum = 0;
  for (let k = failedA; k <= Math.min(a, failed); k += 1) {
    if (failed - k <= b) sum += Math.exp(logChoose(a, k) + logChoose(b, failed - k) - logChoose(a + b, failed));
  }
  return Math.min(1, Math.round(sum * 10_000) / 10_000);
};

/** Failed repairs of the trial that were sent on: a letter recorded, or handed over. */
const sentOn = async (trialId) => {
  const [row] = await sequelize.query(
    `SELECT COUNT(DISTINCT r.issue_id) AS n FROM trial_sites s JOIN city_records r ON r.id = s.record_id
      WHERE s.trial_id = :trialId AND r.issue_id IS NOT NULL
        AND (EXISTS (SELECT 1 FROM handovers h WHERE h.issue_id = r.issue_id)
          OR EXISTS (SELECT 1 FROM audit_log a WHERE a.action = 'notice.sent' AND a.target_id = r.issue_id::text))`,
    { type: QueryTypes.SELECT, replacements: { trialId } }
  );
  return Number(row.n);
};

const person = (user) => (user ? { id: user.id, name: user.name } : null);

/**
 * A trial as the viewer may see it. While it runs, nobody learns which list a
 * site is from, why it was chosen, or what the other engineer answered.
 */
const trialDetail = async (id, viewer) => {
  const trial = await Trial.findByPk(id, {
    include: [
      { model: User, as: 'engineer', attributes: ['id', 'name'] },
      { model: User, as: 'second_engineer', attributes: ['id', 'name'] },
      { model: TrialSite, as: 'sites', separate: true, order: [['number', 'ASC']], include: [
        { model: CityRecord, as: 'record' },
        { model: SiteVisit, as: 'visits', separate: true, include: [{ model: User, as: 'visitor', attributes: ['id', 'name'] }] },
      ] },
      { model: TrialDay, as: 'days', separate: true, order: [['day', 'ASC']] },
      { model: TrialFault, as: 'faults', separate: true, order: [['day', 'ASC'], ['id', 'ASC']] },
    ],
  });
  if (!trial) throw new Refusal(404, 'Trial not found');
  const finished = trial.status === 'finished';
  const lists = finished ? listsOf(trial.sealed) : null;
  const facts = summarise({ trial, sites: trial.sites, days: trial.days, faults: trial.faults, sent: await sentOn(id) });
  const isSecond = trial.second_engineer_id === viewer.userId;
  // Running: only numbers that give nothing away.
  const progress = { sites: facts.sites, visited: facts.visited, second_planned: facts.second.planned, second_visited: facts.second.visited, days_logged: trial.days.length, faults: trial.faults.length };

  return {
    id: trial.id, name: trial.name, wards: trial.wards, category: trial.category, status: trial.status, starts_on: trial.starts_on,
    working_days: trial.working_days, ranked_sites: trial.ranked_sites, random_sites: trial.random_sites, second_sites: trial.second_sites,
    ranked_by: trial.ranked_by, seal: trial.seal, engineer: person(trial.engineer), second_engineer: person(trial.second_engineer),
    created_at: trial.created_at, finished_at: trial.finished_at, finish_reason: trial.finish_reason, progress,
    days: trial.days.map((day) => ({ day: day.day, used: day.used, note: day.note })),
    faults: trial.faults.map((fault) => ({ id: fault.id, day: fault.day, what: fault.what, fixed: fault.fixed, day_lost: fault.day_lost })),
    sites: trial.sites
      .filter((site) => finished || !isSecond || site.second)
      .map((site) => {
        const own = site.visits.find((visit) => visit.second === isSecond);
        const show = (visit) => visit && {
          result: visit.result, note: visit.note, photo_url: visit.photo_url, photo_no: visit.photo_no, distance_m: visit.distance_m,
          latitude: visit.latitude === null ? null : Number(visit.latitude), longitude: visit.longitude === null ? null : Number(visit.longitude),
          visited_at: visit.visited_at, visited_by: person(visit.visitor),
        };
        return {
          number: site.number, category: site.record.category, kind_text: site.record.kind_text, ward: site.record.ward, address: site.record.address,
          latitude: site.record.latitude === null ? null : Number(site.record.latitude), longitude: site.record.longitude === null ? null : Number(site.record.longitude),
          filed_on: site.record.filed_on, closed_on: site.record.closed_on, ref: site.record.ref,
          visited: Boolean(own),
          // Your own answer; everybody's when it is over.
          visit: finished ? show(site.visits.find((visit) => !visit.second)) || null : own && own.visited_by === viewer.userId ? show(own) : null,
          ...(finished && { second_visit: show(site.visits.find((visit) => visit.second)) || null, list: lists.get(site.number), issue_id: site.record.issue_id }),
        };
      }),
    ...(finished && { outcome: { ...facts, lists: compareLists({ sites: trial.sites, sealed: trial.sealed }) }, sealed: trial.sealed }),
  };
};

module.exports = { CLOSED_BEFORE_DAYS, PASS, startTrial, summarise, compareLists, chanceOf, trialDetail, seal };
