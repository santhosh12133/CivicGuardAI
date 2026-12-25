const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
require('../helpers/env');
const { sequelize, Issue, IssueUpdate } = require('../../src/models');
const { syncSchema } = require('../../src/config/schema');

// The real server.js as its own process, started and stopped the way a host does it.

const API_DIR = path.join(__dirname, '..', '..');
const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const startServer = async (t, env = {}) => {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API_DIR,
    env: { ...process.env, NODE_ENV: 'production', DB_SYNC: 'true', PORT: String(port), ...env },
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  const exited = new Promise((resolve) => { child.once('exit', (code, signal) => resolve({ code, signal })); });
  t.after(() => child.kill('SIGKILL'));
  const deadline = Date.now() + 20_000;
  while (!log.includes('listening on port')) {
    if (Date.now() > deadline) throw new Error(`The server did not start:\n${log}`);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  return { url: `http://127.0.0.1:${port}`, port, child, exited, log: () => log };
};

before(async () => { await sequelize.getQueryInterface().dropAllTables(); });
after(async () => { await sequelize.close(); });

test('several instances starting together on an empty database all come up', async (t) => {
  await sequelize.query('DROP TYPE IF EXISTS "enum_issues_status", "enum_users_role" CASCADE');
  const servers = await Promise.all([startServer(t), startServer(t), startServer(t)]);
  for (const server of servers) {
    assert.deepEqual(await (await fetch(`${server.url}/health`)).json(), { status: 'ok', database: 'ok' });
  }
  assert.deepEqual(await syncSchema(), [], 'nothing left to add');
});

test('SIGTERM lets a request in progress finish, then exits cleanly', async (t) => {
  await syncSchema();
  await Issue.create({ title: 'Slow one', description: 'x', latitude: 12, longitude: 77 });
  const server = await startServer(t);

  // Hold a lock so that the request is still waiting when the signal arrives.
  const lock = await sequelize.transaction();
  await sequelize.query('LOCK TABLE issues IN ACCESS EXCLUSIVE MODE', { transaction: lock });
  const slow = fetch(`${server.url}/api/issues`);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  server.child.kill('SIGTERM');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  await assert.rejects(fetch(`${server.url}/health`), 'no new connections while stopping');
  await lock.commit();

  const res = await slow;
  assert.equal(res.status, 200);
  assert.equal((await res.json())[0].title, 'Slow one');
  assert.deepEqual(await server.exited, { code: 0, signal: null });
  assert.match(server.log(), /finishing requests in progress/);
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
});

test('a request that never finishes cannot hold up a restart for ever', async (t) => {
  const server = await startServer(t, { SHUTDOWN_TIMEOUT_MS: '500' });
  const lock = await sequelize.transaction();
  await sequelize.query('LOCK TABLE issues IN ACCESS EXCLUSIVE MODE', { transaction: lock });
  const stuck = fetch(`${server.url}/api/issues`).catch(() => 'cut off');
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  const startedAt = Date.now();
  server.child.kill('SIGTERM');
  assert.equal((await server.exited).code, 1);
  assert.ok(Date.now() - startedAt < 5000);
  assert.equal(await stuck, 'cut off');
  await lock.rollback();
});

test('requests are logged with an id, and without personal data', async (t) => {
  const server = await startServer(t);
  const res = await fetch(`${server.url}/api/issues?q=private-words&limit=1`, { headers: { 'X-Request-Id': 'from-the-proxy-1' } });
  assert.equal(res.headers.get('x-request-id'), 'from-the-proxy-1');
  await fetch(`${server.url}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'bad id\twith spaces' },
    body: JSON.stringify({ email: 'someone@example.com', password: 'hunter2-hunter2' }),
  });
  const broken = await fetch(`${server.url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  assert.equal((await broken.json()).requestId, broken.headers.get('x-request-id'));
  await fetch(`${server.url}/health`);
  await new Promise((resolve) => { setTimeout(resolve, 100); });

  const log = server.log();
  assert.match(log, /^request GET \/api\/issues 200 \d+ms id=from-the-proxy-1$/m);
  assert.match(log, /^request POST \/api\/auth\/login 401 \d+ms id=[0-9a-f-]{36}$/m);
  assert.match(log, /^Rejected request: id=\S+ 400 /m);
  assert.doesNotMatch(log, /private-words|someone@example|hunter2|with spaces|127\.0\.0\.1|\/health/);
});

test('one account can send only so many reports an hour; others are not affected', async (t) => {
  const server = await startServer(t, { REPORTS_PER_HOUR: '2' });
  const signUp = async (name) => {
    const res = await fetch(`${server.url}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email: `${name}@example.com`, password: 'limit-password' }),
    });
    assert.equal(res.status, 201);
    return (await res.json()).token;
  };
  const report = (token) =>
    fetch(`${server.url}/api/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: 'Pothole', description: 'Deep', latitude: 12.97, longitude: 77.59 }),
    });
  const [busy, other] = [await signUp('busy'), await signUp('other')];

  assert.equal((await report(busy)).status, 201);
  assert.equal((await report(busy)).status, 201);
  const refused = await report(busy);
  assert.equal(refused.status, 429);
  const wait = Number(refused.headers.get('retry-after'));
  assert.ok(wait > 3500 && wait <= 3600, `asked to wait ${wait} s`);
  assert.match((await refused.json()).message, /a lot of reports/);

  // Same address, different account.
  assert.equal((await report(other)).status, 201);
  // Only sending is limited.
  assert.equal((await fetch(`${server.url}/api/issues?mine=true`, { headers: { Authorization: `Bearer ${busy}` } })).status, 200);
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
});

test('refuses to start with a weak secret', async () => {
  const child = spawn(process.execPath, ['server.js'], { cwd: API_DIR, env: { ...process.env, JWT_SECRET: 'short' } });
  let log = '';
  child.stderr.on('data', (chunk) => { log += chunk; });
  const code = await new Promise((resolve) => { child.once('exit', resolve); });
  assert.equal(code, 1);
  assert.match(log, /JWT_SECRET must be configured/);
});
