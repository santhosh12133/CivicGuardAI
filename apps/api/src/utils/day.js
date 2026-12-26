// Which day it is where the city is. Servers run on UTC, and in India the first
// five and a half hours of a day are still yesterday there.
const zone = () => process.env.TIME_ZONE || 'Asia/Kolkata';

const formats = new Map();
const formatFor = (timeZone) => {
  if (!formats.has(timeZone)) {
    // en-CA writes a day as 2026-12-27.
    formats.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  }
  return formats.get(timeZone);
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The calendar day (2026-12-27) of a moment. A calendar day stays as it is. */
const dayOf = (time, timeZone = zone()) => (typeof time === 'string' && DAY.test(time) ? time : formatFor(timeZone).format(new Date(time)));

const today = (timeZone) => dayOf(Date.now(), timeZone);

/** The day that many days after a moment or a calendar day. */
const addDays = (time, days) => new Date(Date.parse(dayOf(time)) + days * 86_400_000).toISOString().slice(0, 10);

// Browsers still send the old names of these places ("Asia/Calcutta" for all of
// India), and newer systems, so also newer PostgreSQL images, no longer know them.
const RENAMED = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

/** The present name of a time zone, or null if there is no such place. */
const timeZoneName = (name) => {
  try {
    const { timeZone } = new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions();
    if (/^[+-]/.test(timeZone)) return null; // PostgreSQL reads the sign of an offset the other way round
    return RENAMED[timeZone] || timeZone;
  } catch {
    return null;
  }
};

module.exports = { addDays, dayOf, timeZoneName, today };
