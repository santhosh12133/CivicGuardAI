const { getDistance } = require('geolib');
const { Issue, IssueUpdate, SiteVisit } = require('../models');
const { isoDate, startWatching } = require('./repairs');
const { categoryText } = require('./drafts');
const audit = require('./audit');

const recordTarget = (record) => ({ type: 'city_record', id: record.id, label: `${record.ref} ${record.kind_text || record.category}` });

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
  // While another agency has it, the damage is known and theirs to repair.
  if (seen.result !== 'damage' || record.issue_id || record.handed_over === 'open') return { visit, issueId: record.issue_id };

  // Where the visitor stands is the better position; a file often has none.
  const position = at || place;
  if (!position) return { visit, issueId: null };
  const contractor = record.contractor;
  const agency = record.agency;
  const issue = await Issue.create(
    {
      title: `${categoryText(record.category, 'en')}: the repair did not hold`,
      description: `The city closed complaint ${record.ref}${record.closed_on ? ` on ${record.closed_on}` : ''}. A visit on ${isoDate(Date.now())} found the damage.`,
      category: record.category, ...position, address: record.address || record.ward, photo_url: photoUrl, user_id: null, status: 'Open',
      responsible_type: contractor ? 'contractor' : agency ? 'agency' : null, responsible_name: contractor || agency || null,
      liable_until: contractor ? record.liable_until : null,
    },
    { transaction }
  );
  await IssueUpdate.create(
    { issue_id: issue.id, user_id: userId, to_status: 'Open', note: ['Visited: the damage is there.', seen.note].filter(Boolean).join(' '), photo_url: photoUrl },
    { transaction }
  );
  await record.update({ issue_id: issue.id }, { transaction });
  return { visit, issueId: issue.id };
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
      description: `The city passed complaint ${record.ref} to ${handover.agency} on ${handover.sent_on}. They confirmed the repair with a photo.`,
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

module.exports = { recordTarget, recordSiteVisit, watchAgencyRepair };
