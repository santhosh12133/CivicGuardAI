// Plain-text logs on stdout/stderr. Errors keep the "Unhandled error:" prefix
// that the log queries in docs/operations/runbook.md look for.

const requestLogsOn = () =>
  process.env.LOG_REQUESTS ? process.env.LOG_REQUESTS === 'true' : process.env.NODE_ENV === 'production';

// One line per request. No IP address, query string, body or user: paths are
// enough to see what is slow or failing.
const logRequest = ({ id, method, path, status, ms }) => {
  if (!requestLogsOn()) return;
  console.log(`request ${method} ${path} ${status} ${Math.round(ms)}ms id=${id}`);
};

module.exports = { logRequest };
