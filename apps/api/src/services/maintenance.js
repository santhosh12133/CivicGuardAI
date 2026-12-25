const { Op } = require('sequelize');
const { Notification, OtpCode, Session } = require('../models');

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

/** Runs cleanUp() a few minutes after start-up and then daily. Returns a function that stops it. */
const startMaintenance = () => {
  const run = () =>
    cleanUp()
      .then(({ codes, sessions, notifications }) => {
        if (codes || sessions || notifications) {
          console.log(`Removed old rows: ${codes} codes, ${sessions} sessions, ${notifications} notifications`);
        }
      })
      .catch((error) => console.warn('Could not remove old rows:', error.message));
  const first = setTimeout(run, 5 * 60 * 1000);
  const daily = setInterval(run, DAY);
  first.unref();
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
};

module.exports = { cleanUp, startMaintenance, NOTIFICATION_DAYS };
