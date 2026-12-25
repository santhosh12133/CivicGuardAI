const { Op, QueryTypes } = require('sequelize');
const { sequelize, RepairAnswer, RepairCheck } = require('../models');
const { CATEGORIES } = require('../constants/categories');

// What happens after "Resolved": planned visits to see whether the repair
// held, who has to act when it did not, and the letter to tell them.

const DAY = 24 * 60 * 60 * 1000;
const CHECK_AFTER_DAYS = { day_30: 30, day_90: 90 };
// Look once more while the contractor still has to repair it for free.
const BEFORE_LIABILITY_ENDS_DAYS = 30;
const RESPONSIBLE_TYPES = ['contractor', 'agency', 'city'];
const SAME_SPOT_M = 50;

const isoDate = (date) => new Date(date).toISOString().slice(0, 10);
const addDays = (date, days) => isoDate(new Date(date).getTime() + days * DAY);

// ---------------------------------------------------------------- planning

/** Plans a visit. Does nothing if one of that kind is already waiting. */
const planCheck = ({ issue, kind, dueOn, reason = null, transaction }) =>
  RepairCheck.bulkCreate(
    [{ issue_id: issue.id, kind, due_on: dueOn, reason, repaired_at: issue.resolved_at }],
    { ignoreDuplicates: true, transaction }
  );

/**
 * The visit before the contractor's liability ends. Call it when an issue is
 * resolved and whenever the responsible party or the date changes.
 */
const planLiabilityCheck = async (issue, { today = isoDate(Date.now()), transaction }) => {
  await RepairCheck.destroy({ where: { issue_id: issue.id, kind: 'liability', result: null }, transaction });
  const until = issue.liable_until;
  if (issue.status !== 'Resolved' || issue.responsible_type !== 'contractor' || !until || until < today) return;
  const planned = addDays(until, -BEFORE_LIABILITY_ENDS_DAYS);
  await planCheck({ issue, kind: 'liability', dueOn: planned < today ? today : planned, transaction });
};

/** An issue was just resolved: plan the visits. */
const startWatching = async (issue, { transaction }) => {
  await RepairAnswer.destroy({ where: { issue_id: issue.id }, transaction }); // about an earlier repair
  for (const [kind, days] of Object.entries(CHECK_AFTER_DAYS)) {
    await planCheck({ issue, kind, dueOn: addDays(issue.resolved_at, days), transaction });
  }
  await planLiabilityCheck(issue, { transaction });
};

/** An issue is no longer resolved: there is no repair to look at. */
const stopWatching = async (issue, { transaction }) => {
  await RepairCheck.destroy({ where: { issue_id: issue.id, result: null }, transaction });
  await RepairAnswer.destroy({ where: { issue_id: issue.id }, transaction });
};

// ---------------------------------------------------------------- who must act

/** The responsible party as staff see it, or null when nobody is recorded. */
const responsibleFor = (issue, today = isoDate(Date.now())) => {
  if (!issue.responsible_type) return null;
  const contractor = issue.responsible_type === 'contractor';
  return {
    type: issue.responsible_type,
    name: issue.responsible_name || null,
    liable_until: contractor ? issue.liable_until || null : null,
    // null: the end of the liability is not recorded.
    liable: contractor ? (issue.liable_until ? issue.liable_until >= today : null) : null,
  };
};

const DATE_TEXT = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const dateText = (date) => DATE_TEXT.format(new Date(date));
const daysBetween = (from, to) => Math.round((Date.parse(isoDate(to)) - Date.parse(isoDate(from))) / DAY);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * A first version of the letter to whoever has to act, for an engineer to
 * edit. Only says what the record shows.
 *
 * `failed` is the latest visit that found the damage back, if any.
 */
const draftNotice = (issue, { failed = null, supporters = 0, today = isoDate(Date.now()) } = {}) => {
  const party = responsibleFor(issue, today);
  const liableContractor = party?.type === 'contractor' && party.liable !== false;
  const kind = liableContractor ? 'contractor' : party?.type === 'agency' ? 'agency' : 'city';
  const category = CATEGORIES.find((item) => item.id === issue.category)?.label || issue.category;
  const place = issue.address || `${Number(issue.latitude)}, ${Number(issue.longitude)}`;
  const to = kind === 'city' ? 'City repair crew' : party.name || (kind === 'contractor' ? '[contractor]' : '[agency]');

  const subject = {
    contractor: failed ? `Repair has failed: ${category}, ${place}` : `Repair needed: ${category}, ${place}`,
    agency: `Request for repair: ${category}, ${place}`,
    city: `Work order: ${category}, ${place}`,
  }[kind];

  const opening = [];
  if (failed) opening.push(`The repair described below was visited on ${dateText(failed.checked_at)} and the damage was found again.`);
  else opening.push('The problem described below was reported by a resident.');
  if (kind === 'contractor') {
    opening.push(
      party.liable_until
        ? `According to our record you are liable for defects in this work until ${dateText(party.liable_until)}.`
        : 'According to our record you carried out this work. [Add the date until which the contractor is liable.]'
    );
  } else if (kind === 'agency') {
    opening.push('According to our record it belongs to your organisation.');
  } else if (party?.type === 'contractor') {
    opening.push(`The liability of the contractor${party.name ? `, ${party.name},` : ''} ended on ${dateText(party.liable_until)}.`);
  }

  const facts = [
    ['Problem', `${category}. ${issue.title}`],
    ['Place', `${place}\n  https://www.google.com/maps/search/?api=1&query=${Number(issue.latitude)},${Number(issue.longitude)}`],
    ['Reported', dateText(issue.created_at)],
    supporters > 0 && ['Also seen by', plural(supporters, 'other resident')],
    failed?.repaired_at && ['Repaired', dateText(failed.repaired_at)],
    failed && [
      'Visited',
      dateText(failed.checked_at) +
        (failed.repaired_at ? `, ${plural(daysBetween(failed.repaired_at, failed.checked_at), 'day')} after the repair` : ''),
    ],
    failed?.note && ['Found', failed.note],
    failed?.photo_url && ['Photo of the visit', failed.photo_url],
    issue.photo_url && ['Photo of the report', issue.photo_url],
    ['Report number', issue.id],
  ].filter(Boolean);

  const request = {
    contractor: 'Please inspect the place, make the repair good under your contract, and send us a dated photo when the work is done.',
    agency: 'Please inspect the place, arrange the repair, and send us your reference number and a dated photo when the work is done.',
    city: 'Please inspect the place, carry out the repair, and upload a dated photo when the work is done.',
  }[kind];

  const body = [
    `To: ${to}`,
    `Date: ${dateText(today)}`,
    '',
    opening.join(' '),
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    '',
    request,
    '',
    '[Name and post of the engineer]',
  ].join('\n');
  return { kind, to, subject, body };
};

// ---------------------------------------------------------------- the same spot

// Metres between issues i and o, precise enough at this range.
const METRES = `sqrt(power((i.latitude - o.latitude) * 111320, 2)
  + power((i.longitude - o.longitude) * 111320 * cos(radians(o.latitude)), 2))`;
// A box first, because it can use the index.
const SAME_SPOT = `i.category = o.category AND i.id <> o.id
  AND i.latitude BETWEEN o.latitude - 0.0005 AND o.latitude + 0.0005
  AND i.longitude BETWEEN o.longitude - 0.0005 / greatest(cos(radians(o.latitude)), 0.01)
                      AND o.longitude + 0.0005 / greatest(cos(radians(o.latitude)), 0.01)
  AND ${METRES} <= ${SAME_SPOT_M}`;

/** Repairs of the same kind at the same spot in the two years before this report. */
const findEarlierRepairs = async (issue) => {
  const rows = await sequelize.query(
    `SELECT i.id, i.title, i.resolved_at, i.responsible_type, i.responsible_name, i.liable_until,
            round(${METRES}) AS distance_m
       FROM issues o JOIN issues i ON ${SAME_SPOT}
      WHERE o.id = :id AND i.status = 'Resolved'
        AND i.resolved_at BETWEEN o.created_at - interval '2 years' AND o.created_at
      ORDER BY i.resolved_at DESC LIMIT 5`,
    { type: QueryTypes.SELECT, replacements: { id: issue.id } }
  );
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    resolved_at: row.resolved_at,
    days_before: daysBetween(row.resolved_at, issue.created_at),
    distance_m: Number(row.distance_m),
    responsible: responsibleFor(row),
  }));
};

/** For each issue, how often the same problem was reported there in the year before. */
const countEarlierReports = async (issueIds) => {
  if (!issueIds.length) return new Map();
  const rows = await sequelize.query(
    `SELECT o.id, COUNT(*) AS n FROM issues o JOIN issues i ON ${SAME_SPOT}
      WHERE o.id IN (:issueIds) AND i.created_at BETWEEN o.created_at - interval '1 year' AND o.created_at
      GROUP BY o.id`,
    { type: QueryTypes.SELECT, replacements: { issueIds } }
  );
  return new Map(rows.map((row) => [row.id, Number(row.n)]));
};

// ---------------------------------------------------------------- residents

/** How people answered "Is it really fixed?" */
const countAnswers = async (issueId, { transaction } = {}) => {
  const rows = await RepairAnswer.findAll({ where: { issue_id: issueId }, attributes: ['fixed'], raw: true, transaction });
  const fixed = rows.filter((row) => row.fixed).length;
  return { fixed, not_fixed: rows.length - fixed };
};

// ---------------------------------------------------------------- statistics

/** For the overview. `inRange(column)` is an SQL condition on a timestamp. */
const repairStats = async ({ inRange, replacements }) => {
  const today = isoDate(Date.now());
  const [due, upcoming, visits, answers, proof, parties] = await Promise.all([
    RepairCheck.count({ where: { result: null, due_on: { [Op.lte]: today } } }),
    RepairCheck.count({ where: { result: null, due_on: { [Op.gt]: today } } }),
    sequelize.query(
      `SELECT kind, result, COUNT(*) AS n FROM repair_checks
        WHERE result IS NOT NULL AND ${inRange('checked_at')} GROUP BY kind, result`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      `SELECT COUNT(*) FILTER (WHERE fixed) AS fixed, COUNT(*) FILTER (WHERE NOT fixed) AS not_fixed
         FROM repair_answers WHERE ${inRange('updated_at')}`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      `SELECT COUNT(*) AS total, COUNT(resolved_photo_url) AS with_photo
         FROM issues WHERE status = 'Resolved' AND ${inRange('resolved_at')}`,
      { type: QueryTypes.SELECT, replacements }
    ),
    sequelize.query(
      // One line per name whatever its capitals, in the spelling used most.
      `SELECT responsible_type AS type, mode() WITHIN GROUP (ORDER BY responsible_name) AS name,
              COUNT(*) FILTER (WHERE result = 'holding') AS holding, COUNT(*) FILTER (WHERE result = 'failed') AS failed
         FROM repair_checks
        WHERE result IN ('holding', 'failed') AND responsible_type IS NOT NULL AND ${inRange('checked_at')}
        GROUP BY responsible_type, lower(trim(coalesce(responsible_name, '')))
        ORDER BY COUNT(*) DESC, 2 LIMIT 10`,
      { type: QueryTypes.SELECT, replacements }
    ),
  ]);
  const count = (result, kinds) =>
    visits.filter((row) => row.result === result && (!kinds || kinds.includes(row.kind))).reduce((sum, row) => sum + Number(row.n), 0);
  return {
    due,
    upcoming,
    visited: { holding: count('holding'), failed: count('failed'), unclear: count('unclear'), not_found: count('not_found') },
    after30Days: { holding: count('holding', ['day_30']), failed: count('failed', ['day_30']) },
    after90Days: { holding: count('holding', ['day_90']), failed: count('failed', ['day_90']) },
    residents: { fixed: Number(answers[0].fixed), notFixed: Number(answers[0].not_fixed) },
    closures: { total: Number(proof[0].total), withPhoto: Number(proof[0].with_photo) },
    byResponsible: parties.map((row) => ({ type: row.type, name: row.name, holding: Number(row.holding), failed: Number(row.failed) })),
  };
};

module.exports = {
  RESPONSIBLE_TYPES,
  isoDate,
  daysBetween,
  planCheck,
  planLiabilityCheck,
  startWatching,
  stopWatching,
  responsibleFor,
  draftNotice,
  findEarlierRepairs,
  countEarlierReports,
  countAnswers,
  repairStats,
};
