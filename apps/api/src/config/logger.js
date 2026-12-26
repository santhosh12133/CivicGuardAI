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

// Errors from the database carry the whole statement with its values: names,
// addresses, password hashes, even photos. Log what went wrong without them.
const forLog = (error) => {
  const cause = error?.parent || error?.original;
  if (!cause && !String(error?.name).startsWith('Sequelize')) return error;
  const known = Object.entries({
    code: cause?.code, constraint: cause?.constraint, table: cause?.table, column: cause?.column,
    fields: error.errors?.map((item) => item.path).filter(Boolean).join(', '),
  }).filter(([, value]) => value);
  const where = String(error.stack || '').split('\n').filter((line) => /^\s+at /.test(line)).join('\n');
  return [`${error.name}: ${withoutValues(error.message)}`, ...known.map(([name, value]) => `  ${name}: ${value}`), where].filter(Boolean).join('\n');
};
// PostgreSQL quotes the value it could not read: `invalid input syntax for type uuid: "…"`.
const withoutValues = (message) => String(message || '').replace(/: ".*"$/s, '');

module.exports = { forLog, logRequest };
