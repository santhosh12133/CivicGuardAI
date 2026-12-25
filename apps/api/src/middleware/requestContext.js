const crypto = require('crypto');
const { logRequest } = require('../config/logger');

const SAFE_ID = /^[\w-]{8,64}$/;

// Gives every request an id that appears in the response (X-Request-Id), in
// error bodies and in the log, so a person's screenshot leads to the log line.
const requestContext = (req, res, next) => {
  const given = req.get('x-request-id');
  req.id = SAFE_ID.test(given || '') ? given : crypto.randomUUID();
  res.set('X-Request-Id', req.id);

  const path = req.path;
  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    if (path === '/health' && res.statusCode < 400) return; // called every few seconds by the host
    const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
    logRequest({ id: req.id, method: req.method, path, status: res.statusCode, ms });
  });
  next();
};

module.exports = requestContext;
