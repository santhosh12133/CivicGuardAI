const { forLog } = require('../config/logger');

// What the database refuses because of the request, not because of a fault here:
// text too long for its column, a number out of range, a date or id that isn't one.
const BAD_VALUES = new Set(['22001', '22003', '22007', '22008', '22021', '22P02', '22P05']);

const statusOf = (err) => {
  if (err.statusCode || err.status) return err.statusCode || err.status;
  if (err.name === 'SequelizeUniqueConstraintError') return 409;
  if (err.name === 'SequelizeValidationError' || BAD_VALUES.has(err.parent?.code)) return 400;
  return 500;
};
const MESSAGES = { 400: 'A value in this request is not valid.', 409: 'This has already been saved.' };

const errorHandler = (err, req, res, next) => {
  const statusCode = statusOf(err);
  const id = req.id ? ` id=${req.id}` : '';
  // Every route checks its input first, so one of these means a check is missing.
  const fromDatabase = statusCode < 500 && !err.statusCode && !err.status;

  // Mistakes by the client (bad JSON, too large, wrong origin) need no stack.
  if (statusCode >= 500) console.error(`Unhandled error:${id}`, forLog(err));
  else if (fromDatabase) console.warn(`Refused by the database:${id}`, forLog(err));
  else console.warn(`Rejected request:${id} ${statusCode} ${err.message}`);

  if (res.headersSent) return next(err);

  // Do not expose internal exception details in production. Validation and
  // explicitly created application errors may still provide their message.
  const isProduction = process.env.NODE_ENV === 'production';
  let message = err.message || 'Internal server error';
  if (fromDatabase) message = MESSAGES[statusCode];
  else if (statusCode >= 500 && isProduction) message = 'Internal server error';

  return res.status(statusCode).json({ message, ...(req.id && { requestId: req.id }) });
};

module.exports = errorHandler;
