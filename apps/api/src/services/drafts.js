const { CATEGORIES } = require('../constants/categories');
const { daysBetween, isoDate, responsibleFor } = require('./repairs');

// First versions of letters for an engineer to check, change and send. They
// only say what the record shows. In English and in Kannada.

const LANGUAGES = ['en', 'kn'];
const formats = {
  en: new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  kn: new Intl.DateTimeFormat('kn-IN-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
};
const dateText = (date, lang) => formats[lang].format(new Date(date));
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const CATEGORY_KN = {
  pothole: 'ರಸ್ತೆ ಗುಂಡಿ', road_damage: 'ರಸ್ತೆ ಹಾನಿ', streetlight: 'ಬೀದಿ ದೀಪ', garbage: 'ಕಸ', water_supply: 'ನೀರು ಸರಬರಾಜು',
  drainage: 'ಚರಂಡಿ', traffic_signal: 'ಸಂಚಾರ ಸಿಗ್ನಲ್', fallen_tree: 'ಬಿದ್ದ ಮರ', other: 'ಇತರೆ',
};
const categoryText = (id, lang) => (lang === 'kn' && CATEGORY_KN[id]) || CATEGORIES.find((item) => item.id === id)?.label || id;

const NOTICE = {
  en: {
    crew: 'City repair crew',
    subject: { failed: 'Repair has failed', contractor: 'Repair needed', agency: 'Request for repair', city: 'Work order' },
    again: (on) => `The repair described below was visited on ${on} and the damage was found again.`,
    reported: 'The problem described below was reported by a resident.',
    found: ({ ref, closed, visited }) => `Complaint ${ref} was closed${closed ? ` on ${closed}` : ''}. When the place was visited on ${visited}, the damage was there.`,
    liable: (until) => `According to our record you are liable for defects in this work until ${until}.`,
    liableUnknown: 'According to our record you carried out this work. [Add the date until which the contractor is liable.]',
    agency: 'According to our record it belongs to your organisation.',
    ended: (name, on) => `The liability of the contractor${name ? `, ${name},` : ''} ended on ${on}.`,
    labels: { to: 'To', date: 'Date', problem: 'Problem', place: 'Place', reported: 'Reported', seen: 'Also seen by', repaired: 'Repaired', visited: 'Visited', found: 'Found', visitPhoto: 'Photo of the visit', reportPhoto: 'Photo of the report', number: 'Report number' },
    others: (count) => plural(count, 'other resident'),
    after: (days) => `, ${plural(days, 'day')} after the repair`,
    request: {
      contractor: 'Please inspect the place, make the repair good under your contract, and send us a dated photo when the work is done.',
      agency: 'Please inspect the place, arrange the repair, and send us your reference number and a dated photo when the work is done.',
      city: 'Please inspect the place, carry out the repair, and upload a dated photo when the work is done.',
    },
    signature: '[Name and post of the engineer]',
  },
  kn: {
    crew: 'ನಗರದ ದುರಸ್ತಿ ತಂಡ',
    subject: { failed: 'ದುರಸ್ತಿ ವಿಫಲವಾಗಿದೆ', contractor: 'ದುರಸ್ತಿ ಅಗತ್ಯವಿದೆ', agency: 'ದುರಸ್ತಿಗಾಗಿ ಮನವಿ', city: 'ಕೆಲಸದ ಆದೇಶ' },
    again: (on) => `ಕೆಳಗೆ ವಿವರಿಸಿದ ದುರಸ್ತಿಯನ್ನು ${on} ರಂದು ಪರಿಶೀಲಿಸಲಾಗಿದ್ದು, ಹಾನಿ ಮತ್ತೆ ಕಂಡುಬಂದಿದೆ.`,
    reported: 'ಕೆಳಗೆ ವಿವರಿಸಿದ ಸಮಸ್ಯೆಯನ್ನು ನಾಗರಿಕರೊಬ್ಬರು ವರದಿ ಮಾಡಿದ್ದಾರೆ.',
    found: ({ ref, closed, visited }) => `ದೂರು ಸಂಖ್ಯೆ ${ref} ಅನ್ನು ${closed ? `${closed} ರಂದು ` : ''}ಮುಕ್ತಾಯಗೊಳಿಸಲಾಗಿತ್ತು. ${visited} ರಂದು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿದಾಗ ಹಾನಿ ಕಂಡುಬಂದಿದೆ.`,
    liable: (until) => `ನಮ್ಮ ದಾಖಲೆಯ ಪ್ರಕಾರ, ${until} ರವರೆಗೆ ಈ ಕೆಲಸದ ದೋಷಗಳಿಗೆ ನೀವು ಹೊಣೆಗಾರರಾಗಿರುತ್ತೀರಿ.`,
    liableUnknown: 'ನಮ್ಮ ದಾಖಲೆಯ ಪ್ರಕಾರ ಈ ಕೆಲಸವನ್ನು ನೀವು ಮಾಡಿದ್ದೀರಿ. [ಗುತ್ತಿಗೆದಾರರ ಹೊಣೆಗಾರಿಕೆ ಮುಗಿಯುವ ದಿನಾಂಕವನ್ನು ಸೇರಿಸಿ.]',
    agency: 'ನಮ್ಮ ದಾಖಲೆಯ ಪ್ರಕಾರ ಇದು ನಿಮ್ಮ ಸಂಸ್ಥೆಗೆ ಸೇರಿದೆ.',
    ended: (name, on) => `ಗುತ್ತಿಗೆದಾರರ${name ? ` (${name})` : ''} ಹೊಣೆಗಾರಿಕೆ ${on} ರಂದು ಮುಗಿದಿದೆ.`,
    labels: { to: 'ಗೆ', date: 'ದಿನಾಂಕ', problem: 'ಸಮಸ್ಯೆ', place: 'ಸ್ಥಳ', reported: 'ವರದಿಯಾದ ದಿನ', seen: 'ಇದನ್ನು ಕಂಡ ಇತರ ನಾಗರಿಕರು', repaired: 'ದುರಸ್ತಿಯಾದ ದಿನ', visited: 'ಪರಿಶೀಲಿಸಿದ ದಿನ', found: 'ಕಂಡುಬಂದದ್ದು', visitPhoto: 'ಪರಿಶೀಲನೆಯ ಫೋಟೋ', reportPhoto: 'ವರದಿಯ ಫೋಟೋ', number: 'ವರದಿ ಸಂಖ್ಯೆ' },
    others: (count) => String(count),
    after: (days) => ` (ದುರಸ್ತಿಯಾಗಿ ${days} ದಿನಗಳ ನಂತರ)`,
    request: {
      contractor: 'ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ, ನಿಮ್ಮ ಗುತ್ತಿಗೆಯ ಪ್ರಕಾರ ದುರಸ್ತಿಯನ್ನು ಸರಿಪಡಿಸಿ, ಮತ್ತು ಕೆಲಸ ಮುಗಿದ ನಂತರ ದಿನಾಂಕ ಸಹಿತ ಫೋಟೋವನ್ನು ನಮಗೆ ಕಳುಹಿಸಿ.',
      agency: 'ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ, ದುರಸ್ತಿ ಮಾಡಿಸಿ, ಮತ್ತು ನಿಮ್ಮ ಉಲ್ಲೇಖ ಸಂಖ್ಯೆ ಹಾಗೂ ಕೆಲಸ ಮುಗಿದ ನಂತರ ದಿನಾಂಕ ಸಹಿತ ಫೋಟೋವನ್ನು ನಮಗೆ ಕಳುಹಿಸಿ.',
      city: 'ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ, ದುರಸ್ತಿ ಮಾಡಿ, ಮತ್ತು ಕೆಲಸ ಮುಗಿದ ನಂತರ ದಿನಾಂಕ ಸಹಿತ ಫೋಟೋವನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಿ.',
    },
    signature: '[ಅಭಿಯಂತರರ ಹೆಸರು ಮತ್ತು ಹುದ್ದೆ]',
  },
};

/**
 * The letter to whoever has to act on an issue.
 *
 * `failed` is the latest visit that found the damage back, if any. `record` is
 * the city's closed complaint that the issue came from, if it did.
 */
const draftNotice = (issue, { failed = null, record = null, supporters = 0, today = isoDate(Date.now()), lang = 'en' } = {}) => {
  const words = NOTICE[lang];
  const on = (date) => dateText(date, lang);
  const party = responsibleFor(issue, today);
  const liableContractor = party?.type === 'contractor' && party.liable !== false;
  const kind = liableContractor ? 'contractor' : party?.type === 'agency' ? 'agency' : 'city';
  const category = categoryText(issue.category, lang);
  const place = issue.address || `${Number(issue.latitude)}, ${Number(issue.longitude)}`;
  const to = kind === 'city' ? words.crew : party.name || (kind === 'contractor' ? '[contractor]' : '[agency]');
  const subject = `${kind === 'contractor' && failed ? words.subject.failed : words.subject[kind]}: ${category}, ${place}`;

  const found = record && { ref: record.ref, closed: record.closed_on && on(record.closed_on), visited: on(record.visited_at || issue.created_at) };
  const opening = [failed ? words.again(on(failed.checked_at)) : found ? words.found(found) : words.reported];
  if (kind === 'contractor') opening.push(party.liable_until ? words.liable(on(party.liable_until)) : words.liableUnknown);
  else if (kind === 'agency') opening.push(words.agency);
  else if (party?.type === 'contractor') opening.push(words.ended(party.name, on(party.liable_until)));

  const { labels } = words;
  const facts = [
    [labels.problem, issue.title.startsWith(category) ? issue.title : `${category}. ${issue.title}`],
    [labels.place, `${place}\n  https://www.google.com/maps/search/?api=1&query=${Number(issue.latitude)},${Number(issue.longitude)}`],
    [labels.reported, on(record ? record.filed_on : issue.created_at)],
    supporters > 0 && [labels.seen, words.others(supporters)],
    failed?.repaired_at && [labels.repaired, on(failed.repaired_at)],
    failed && [labels.visited, on(failed.checked_at) + (failed.repaired_at ? words.after(daysBetween(failed.repaired_at, failed.checked_at)) : '')],
    failed?.note && [labels.found, failed.note],
    failed?.photo_url && [labels.visitPhoto, failed.photo_url],
    issue.photo_url && [record ? labels.visitPhoto : labels.reportPhoto, issue.photo_url],
    [labels.number, issue.id],
  ].filter(Boolean);

  const body = [
    `${labels.to}: ${to}`,
    `${labels.date}: ${on(today)}`,
    '',
    opening.join(' '),
    '',
    ...facts.map(([label, value]) => `${label}: ${value}`),
    '',
    words.request[kind],
    '',
    words.signature,
  ].join('\n');
  return { kind, to, subject, body, lang };
};

// ---------------------------------------------------------------- a closed complaint from the city's files

const CASE = {
  en: {
    closed: (ref, category, note) => (note ? `Complaint ${ref} (${category}) was closed with this note: "${note}".` : `Complaint ${ref} (${category}) was closed without a note.`),
    resident: () => 'The resident told the helpline that it is not fixed. Please open the complaint again, or have the place visited.',
    still_to_do: () => 'The note says that the work is still to be done. Please open the complaint again, or send a dated photo of the finished work.',
    other_agency: ({ agency }) =>
      `The note says the work belongs to ${agency || 'another office'}. Please send the complaint to them, record their reference number, and keep it open until they confirm the repair with a photo.`,
    cannot_act: () => 'The note says that nobody could act on it. Please ask the resident for what is missing, or have the place visited, before the complaint is closed.',
    no_detail: () => 'The note does not say what was done. Please add what was done and a dated photo, or have the place visited.',
    heavy_rain: ({ rain }) => `There was heavy rain since the complaint${rain ? ` (${Math.round(rain.mm)} mm on ${dateText(rain.day, 'en')})` : ''}. Please have the place visited to see whether the repair held.`,
    high_risk: () => 'Problems at this place are often reported again soon after a repair. Please have the place visited to see whether the repair held.',
    random: () => 'One closed complaint in ten is checked, and this one was picked at random. Please have the place visited.',
  },
  kn: {
    closed: (ref, category, note) => (note ? `ದೂರು ಸಂಖ್ಯೆ ${ref} (${category}) ಅನ್ನು ಈ ಟಿಪ್ಪಣಿಯೊಂದಿಗೆ ಮುಕ್ತಾಯಗೊಳಿಸಲಾಗಿದೆ: "${note}".` : `ದೂರು ಸಂಖ್ಯೆ ${ref} (${category}) ಅನ್ನು ಯಾವುದೇ ಟಿಪ್ಪಣಿ ಇಲ್ಲದೆ ಮುಕ್ತಾಯಗೊಳಿಸಲಾಗಿದೆ.`),
    resident: () => 'ಸಮಸ್ಯೆ ಇನ್ನೂ ಸರಿಯಾಗಿಲ್ಲ ಎಂದು ದೂರುದಾರರು ಸಹಾಯವಾಣಿಗೆ ತಿಳಿಸಿದ್ದಾರೆ. ದಯವಿಟ್ಟು ದೂರನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ, ಅಥವಾ ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    still_to_do: () => 'ಕೆಲಸ ಇನ್ನೂ ಬಾಕಿ ಇದೆ ಎಂದು ಟಿಪ್ಪಣಿ ತಿಳಿಸುತ್ತದೆ. ದಯವಿಟ್ಟು ದೂರನ್ನು ಮತ್ತೆ ತೆರೆಯಿರಿ, ಅಥವಾ ಪೂರ್ಣಗೊಂಡ ಕೆಲಸದ ದಿನಾಂಕ ಸಹಿತ ಫೋಟೋವನ್ನು ಕಳುಹಿಸಿ.',
    other_agency: ({ agency }) =>
      `ಈ ಕೆಲಸ ${agency || 'ಬೇರೆ ಕಚೇರಿ'}ಗೆ ಸೇರಿದೆ ಎಂದು ಟಿಪ್ಪಣಿ ತಿಳಿಸುತ್ತದೆ. ದಯವಿಟ್ಟು ದೂರನ್ನು ಅವರಿಗೆ ಕಳುಹಿಸಿ, ಅವರ ಉಲ್ಲೇಖ ಸಂಖ್ಯೆಯನ್ನು ದಾಖಲಿಸಿ, ಮತ್ತು ಅವರು ಫೋಟೋ ಸಹಿತ ದುರಸ್ತಿಯನ್ನು ದೃಢೀಕರಿಸುವವರೆಗೆ ದೂರನ್ನು ತೆರೆದಿಡಿ.`,
    cannot_act: () => 'ಈ ದೂರಿನ ಮೇಲೆ ಕ್ರಮ ಕೈಗೊಳ್ಳಲು ಸಾಧ್ಯವಾಗಿಲ್ಲ ಎಂದು ಟಿಪ್ಪಣಿ ತಿಳಿಸುತ್ತದೆ. ದೂರನ್ನು ಮುಕ್ತಾಯಗೊಳಿಸುವ ಮೊದಲು ದಯವಿಟ್ಟು ದೂರುದಾರರಿಂದ ಅಗತ್ಯ ಮಾಹಿತಿಯನ್ನು ಪಡೆಯಿರಿ, ಅಥವಾ ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    no_detail: () => 'ಯಾವ ಕೆಲಸ ಮಾಡಲಾಗಿದೆ ಎಂದು ಟಿಪ್ಪಣಿ ತಿಳಿಸುವುದಿಲ್ಲ. ದಯವಿಟ್ಟು ಮಾಡಿದ ಕೆಲಸದ ವಿವರ ಮತ್ತು ದಿನಾಂಕ ಸಹಿತ ಫೋಟೋವನ್ನು ಸೇರಿಸಿ, ಅಥವಾ ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    heavy_rain: ({ rain }) => `ದೂರಿನ ನಂತರ ಭಾರಿ ಮಳೆಯಾಗಿದೆ${rain ? ` (${dateText(rain.day, 'kn')} ರಂದು ${Math.round(rain.mm)} ಮಿ.ಮೀ.)` : ''}. ದುರಸ್ತಿ ಸರಿಯಾಗಿ ಉಳಿದಿದೆಯೇ ಎಂದು ತಿಳಿಯಲು ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.`,
    high_risk: () => 'ಈ ಸ್ಥಳದಲ್ಲಿ ದುರಸ್ತಿಯಾದ ಸ್ವಲ್ಪ ಸಮಯದಲ್ಲೇ ಸಮಸ್ಯೆ ಮತ್ತೆ ವರದಿಯಾಗುವ ಸಾಧ್ಯತೆ ಹೆಚ್ಚು. ದುರಸ್ತಿ ಸರಿಯಾಗಿ ಉಳಿದಿದೆಯೇ ಎಂದು ತಿಳಿಯಲು ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.',
    random: () => 'ಮುಕ್ತಾಯಗೊಂಡ ಪ್ರತಿ ಹತ್ತು ದೂರುಗಳಲ್ಲಿ ಒಂದನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತದೆ. ಈ ದೂರನ್ನು ಚೀಟಿ ಎತ್ತಿದಂತೆ ಆಯ್ಕೆ ಮಾಡಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಸ್ಥಳವನ್ನು ಪರಿಶೀಲಿಸಿ.',
  },
};

/** The message about one closed complaint, for the reason it is on the list. */
const draftCase = (record, { rain = null, lang = 'en' } = {}) => {
  const words = CASE[lang];
  const reason = words[record.check_reason] ? record.check_reason : 'random';
  const note = record.note && record.note.length > 400 ? `${record.note.slice(0, 400)}…` : record.note;
  return `${words.closed(record.ref, categoryText(record.category, lang).toLowerCase(), note)} ${words[reason]({ agency: record.agency, rain })}`;
};

module.exports = { LANGUAGES, dateText, categoryText, draftNotice, draftCase };
