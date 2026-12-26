const test = require('node:test');
const assert = require('node:assert/strict');
const errorHandler = require('../../src/middleware/errorHandler');

const run = (err, nodeEnv) => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = nodeEnv;
  const res = {};
  const original = { error: console.error, warn: console.warn };
  console.error = console.warn = () => {}; // the handler logs every error; keep test output quiet
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  try {
    errorHandler(err, {}, res, () => {});
  } finally {
    process.env.NODE_ENV = previous;
    Object.assign(console, original);
  }
  return res;
};

test('hides internal error details in production', () => {
  const res = run(new Error('relation "users" does not exist'), 'production');
  assert.equal(res.statusCode, 500);
  assert.deepEqual(res.body, { message: 'Internal server error' });
});

test('shows internal error details outside production', () => {
  const res = run(new Error('relation "users" does not exist'), 'development');
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.message, 'relation "users" does not exist');
});

test('keeps client error messages in production', () => {
  const err = Object.assign(new Error('Image must be 10 MB or smaller'), { statusCode: 413 });
  const res = run(err, 'production');
  assert.equal(res.statusCode, 413);
  assert.equal(res.body.message, 'Image must be 10 MB or smaller');
});

test('honours err.status as well as err.statusCode', () => {
  const err = Object.assign(new Error('Bad JSON'), { status: 400 });
  const res = run(err, 'production');
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.message, 'Bad JSON');
});

// ---------------------------------------------------------------- errors from the database

const databaseError = (name, code, message, more = {}) =>
  Object.assign(new Error(message), {
    name,
    parent: { code, table: 'users', detail: 'Key (email)=(asha@example.test) already exists.', parameters: ['$2b$10$hash', 'asha@example.test'], ...more },
    sql: 'INSERT INTO users ...',
    parameters: ['$2b$10$hash', 'asha@example.test'],
  });

const logged = (err) => {
  const lines = [];
  const original = { error: console.error, warn: console.warn };
  console.error = console.warn = (...parts) => lines.push(require('util').format(...parts));
  const res = { status: () => res, json: () => res };
  try {
    errorHandler(err, {}, res, () => {});
  } finally {
    Object.assign(console, original);
  }
  return lines.join('\n');
};

test('the log says what the database refused, without the values', () => {
  const errors = [
    databaseError('SequelizeDatabaseError', '42P01', 'relation "users" does not exist'),
    databaseError('SequelizeUniqueConstraintError', '23505', 'Validation error', { constraint: 'users_email_key' }),
    databaseError('SequelizeDatabaseError', '22P02', 'invalid input syntax for type uuid: "asha@example.test"'),
  ];
  for (const error of errors) {
    const text = logged(error);
    assert.doesNotMatch(text, /asha|\$2b\$|INSERT/, text);
    assert.match(text, new RegExp(`code: ${error.parent.code}`));
    assert.match(text, /at .*errorHandler\.test\.js/, 'the stack is still there');
  }
  assert.match(logged(errors[0]), /relation "users" does not exist/);
  assert.match(logged(errors[1]), /constraint: users_email_key/);
});

test('values the database refuses are the client\'s mistake, other failures are not', () => {
  assert.equal(run(databaseError('SequelizeDatabaseError', '22001', 'value too long'), 'production').statusCode, 400);
  assert.equal(run(databaseError('SequelizeUniqueConstraintError', '23505', 'Validation error'), 'production').statusCode, 409);
  const fault = run(databaseError('SequelizeDatabaseError', '42P01', 'relation "users" does not exist'), 'production');
  assert.equal(fault.statusCode, 500);
  assert.equal(fault.body.message, 'Internal server error');
});
