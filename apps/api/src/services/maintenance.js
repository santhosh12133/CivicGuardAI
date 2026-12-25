const { Op } = require('sequelize');
const { Notification, OtpCode, Session } = require('../models');
const { failInterrupted, onImport } = require('./cityImports');
const { fetchRain, planRainVisits } = require('./rain');
const { hideInStoredPhotos } = require('./privacy');
const { refreshUrgency } = require('./urgency');
const risk = require('./risk');

const DAY = 24 * 60 * 60 * 1000;
const NOTIFICATION_DAYS = 90;

/**
 * Deletes rows nobody needs any more: used or expired codes, sessions that
 * ended over a month ago, and old notifications. Harmless when several API
 * instances do it at once.
 */
const cleanUp = async (now = Date.now()) => {
  const codes = await OtpCode.destroy({ where: { expires_at: { [Op.lt]: new Date(now - DAY) } } });
  const ended = new Date(now - 30 * DAY);
  const sessions = await Session.destroy({
    where: { [Op.or]: [{ expires_at: { [Op.lt]: ended } }, { revoked_at: { [Op.lt]: ended } }] },
  });
  const notifications = await Notification.destroy({
    where: { created_at: { [Op.lt]: new Date(now - NOTIFICATION_DAYS * DAY) } },
  });
  return { codes, sessions, notifications };
};

/** Runs each piece of work even if the one before it fails. */
const inTurn = async (work) => {
  for (const [name, run] of Object.entries(work)) {
    try {
      const done = await run();
      const said = typeof done === 'object' && done !== null ? Object.entries(done).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`).join(', ') : done;
      if (said) console.log(`Maintenance, ${name}: ${said}`);
    } catch (error) {
      console.warn(`Maintenance, ${name}: ${error.message}`);
    }
  }
};

/** Once a day. */
const daily = () =>
  inTurn({
    'old rows removed': cleanUp,
    'days of rain read': fetchRain,
    'visits after rain planned': planRainVisits,
    'repairs scored': risk.scoreClosures,
    'prediction checked': async () => ((await risk.checkedThisMonth()) ? 0 : ((await risk.checkMonth()) === false ? 'it no longer works and was switched off' : 0)),
    // Last: it looks at the rain, the visits and the days left of a contractor's liability.
    'urgencies changed': () => refreshUrgency(),
  });

/** Every ten minutes: what a restart, or a pause of the helper service, left undone. */
const often = () => inTurn({ 'files given up': async () => (await failInterrupted())[0], photos: hideInStoredPhotos });

// What follows from a new file.
onImport((job) => (job.kind === 'rain' ? inTurn({ 'visits after rain planned': planRainVisits }) : null));
onImport((job) => (job.kind === 'complaints' ? inTurn({ 'repairs scored': risk.scoreClosures }) : null));
onImport((job) => (job.kind === 'places' ? inTurn({ 'urgencies changed': () => refreshUrgency() }) : null));

/** Starts the regular work a few minutes after start-up. Returns a function that stops it. */
const startMaintenance = () => {
  let busy = false;
  const oneAtATime = (work) => async () => {
    if (busy) return;
    busy = true;
    try {
      await work();
    } finally {
      busy = false;
    }
  };
  const timers = [
    setTimeout(oneAtATime(daily), 5 * 60 * 1000),
    setInterval(oneAtATime(daily), DAY),
    setTimeout(oneAtATime(often), 60 * 1000),
    setInterval(oneAtATime(often), 10 * 60 * 1000),
  ];
  for (const timer of timers) timer.unref();
  return () => timers.forEach((timer) => clearTimeout(timer));
};

module.exports = { cleanUp, daily, often, startMaintenance, NOTIFICATION_DAYS };
