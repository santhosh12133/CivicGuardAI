const { getDistance } = require('geolib');
const { literal } = require('sequelize');
const { Issue, IssueUpdate, SiteVisit, Work } = require('../models');
const { startWatching } = require('./repairs');
const { categoryText, dateText } = require('./drafts');
const audit = require('./audit');

const recordTarget = (record) => ({ type: 'city_record', id: record.id, label: `${record.ref} ${record.kind_text || record.category}` });

/** Opens an issue for the damage a visit found. Returns its id, or null when nobody knows where it is. `notBy`: an agency that said it is not theirs. */
const openIssueFor = async ({ record, visit, notBy = null, userId, transaction }) => {
  // Where the visitor stood is the better position; a file often has none.
  const at = visit.latitude !== null ? visit : record.latitude !== null ? record : null;
  if (!at) return null;
  const agency = record.agency === notBy ? null : record.agency;
  // The contractor's file knows more about the job than the complaint does.
  const work = record.job_code && (await Work.findOne({ where: { job_code: record.job_code }, order: [literal('liable_until DESC NULLS LAST')], transaction }));
  const contractor = record.contractor || (!agency && work?.contractor) || null;
  const sameParty = work && contractor && work.contractor.trim().toLowerCase() === contractor.trim().toLowerCase();
  const issue = await Issue.create(
    {
      title: `${categoryText(record.category, 'en')}: the repair did not hold`,
      description: `The city closed complaint ${record.ref}${record.closed_on ? ` on ${dateText(record.closed_on, 'en')}` : ''}. A visit on ${dateText(visit.visited_at, 'en')} found the damage.`,
      category: record.category, latitude: Number(at.latitude), longitude: Number(at.longitude), address: record.address || record.ward,
      photo_url: visit.photo_url, user_id: null, status: 'Open',
      responsible_type: contractor ? 'contractor' : agency ? 'agency' : null, responsible_name: contractor || agency || null,
      liable_until: contractor ? record.liable_until || (sameParty ? work.liable_until : null) : null,
    },
    { transaction }
  );
  await IssueUpdate.create(
    { issue_id: issue.id, user_id: userId, to_status: 'Open', note: ['Visited: the damage is there.', visit.note].filter(Boolean).join(' '), photo_url: visit.photo_url },
    { transaction }
  );
  await record.update({ issue_id: issue.id }, { transaction });
  return issue.id;
};

/**
 * What somebody saw at a place from the city's files.
 *
 * Damage opens a normal issue there, with the photo and whoever is responsible,
 * so that it gets a letter, a hand-over and visits like any other, and stays
 * open until a repair holds. A second engineer's visit only records an answer.
 *
 * @returns {Promise<{ visit, issueId }>}
 */
const recordSiteVisit = async ({ record, trialSiteId = null, second = false, seen, photoUrl, userId, transaction }) => {
  const place = record.latitude !== null ? { latitude: Number(record.latitude), longitude: Number(record.longitude) } : null;
  const at = seen.latitude !== null ? { latitude: seen.latitude, longitude: seen.longitude } : null;
  const visit = await SiteVisit.create(
    {
      record_id: record.id, trial_site_id: trialSiteId, second, result: seen.result, note: seen.note, photo_no: seen.photoNo, photo_url: photoUrl,
      latitude: at?.latitude ?? null, longitude: at?.longitude ?? null, distance_m: place && at ? getDistance(place, at) : null,
      visited_by: userId, visited_at: new Date(), client_ref: seen.clientRef,
    },
    { transaction }
  );
  // The log of actions never says what a trial visit found: it would break the seal.
  await audit.record(audit.ACTIONS.CITY_VISITED, {
    actorId: userId, target: recordTarget(record), details: trialSiteId ? { trial: true, second } : { result: seen.result }, transaction,
  });
  if (second) return { visit, issueId: null };

  await record.update({ visited_at: visit.visited_at, visit_result: seen.result }, { transaction });
  // While another agency has it, the damage is theirs to repair. If they send it back, damageLeft() opens the issue.
  if (seen.result !== 'damage' || record.issue_id || record.handed_over === 'open') return { visit, issueId: record.issue_id };
  return { visit, issueId: await openIssueFor({ record, visit, userId, transaction }) };
};

/** An agency sent a complaint back. If a visit found damage meanwhile, the city has to act on it. */
const damageLeft = async ({ record, notBy, userId, transaction }) => {
  if (record.issue_id) return;
  const [visit] = await SiteVisit.findAll({ where: { record_id: record.id, second: false, result: ['damage', 'no_damage'] }, order: [['visited_at', 'DESC']], limit: 1, transaction });
  if (visit?.result === 'damage') await openIssueFor({ record, visit, notBy, userId, transaction });
};

/**
 * Another agency repaired a place from the city's files. It becomes a resolved
 * issue, so that it is looked at again after 30 and 90 days like every repair.
 * Not possible without a position: nobody would find the place again.
 */
const watchAgencyRepair = async ({ record, handover, photoUrl, userId, transaction }) => {
  if (record.latitude === null || record.issue_id) return;
  const issue = await Issue.create(
    {
      title: `${categoryText(record.category, 'en')}: repaired by ${handover.agency}`.slice(0, 200),
      description: `The city passed complaint ${record.ref} to ${handover.agency} on ${dateText(handover.sent_on, 'en')}. They confirmed the repair with a photo.`,
      category: record.category, latitude: Number(record.latitude), longitude: Number(record.longitude), address: record.address || record.ward,
      photo_url: photoUrl, resolved_photo_url: photoUrl, user_id: null, status: 'Resolved', resolved_at: new Date(),
      responsible_type: 'agency', responsible_name: handover.agency,
    },
    { transaction }
  );
  await startWatching(issue, { transaction });
  await IssueUpdate.create(
    { issue_id: issue.id, user_id: userId, to_status: 'Resolved', note: [`${handover.agency} confirmed the repair.`, handover.outcome_note].filter(Boolean).join(' '), photo_url: photoUrl },
    { transaction }
  );
  await record.update({ issue_id: issue.id }, { transaction });
};

module.exports = { recordTarget, recordSiteVisit, watchAgencyRepair, damageLeft };
