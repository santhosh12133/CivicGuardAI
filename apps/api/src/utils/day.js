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

module.exports = { addDays, dayOf, today };
