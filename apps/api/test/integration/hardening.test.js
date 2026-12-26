const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { AuditEntry, Issue, OtpCode, Session, User } = require('../../src/models');
const { outbox } = require('../../src/services/notify');

// What a careless or hostile client can send, and what happens when the same
// request arrives several times at the same moment.

let api;
before(async () => { api = await startTestServer(); });
after(async () => { await api.close(); });

const post = (path, json, token) => api.request('POST', path, { json, token });
const atOnce = (times, run) => Promise.all(Array.from({ length: times }, (_, index) => run(index)));
const statuses = (replies) => replies.map((reply) => reply.status).sort();
const REPORT = { title: 'Pothole', description: 'Deep', latitude: 12.9716, longitude: 77.5946 };
const ACCOUNT = { name: 'Asha', password: 'long-enough-1' };

// ---------------------------------------------------------------- input

test('a report with text that is too long or not text gets a 400', async () => {
  const { token } = await api.createUser('citizen');
  const wrong = [
    { title: 'x'.repeat(256) },
    { title: { a: 1 } },
    { title: ['a', 'b'] },
    { description: 'x'.repeat(5001) },
    { photo_url: `https://example.com/${'x'.repeat(300)}.jpg` },
    { photo_url: 'ftp://example.com/a.jpg' },
  ];
  for (const change of wrong) {
    const res = await post('/api/issues', { ...REPORT, ...change }, token);
    assert.equal(res.status, 400, JSON.stringify(change).slice(0, 60));
  }
  const longest = await post('/api/issues', { ...REPORT, title: 'x'.repeat(255), description: 'x'.repeat(5000) }, token);
  assert.equal(longest.status, 201);
});

test('names and passwords that are too long or not text get a 400', async () => {
  const { email } = await api.createUser('citizen');
  const { token } = await api.createUser('admin');
  for (const change of [{ name: 'n'.repeat(101) }, { name: { a: 1 } }, { password: ['long-enough-1'] }]) {
    const res = await post('/api/auth/register', { ...ACCOUNT, email: 'new@example.test', ...change });
    assert.equal(res.status, 400, JSON.stringify(change).slice(0, 60));
  }
  for (const password of [{ a: 1 }, 12345678]) assert.equal((await post('/api/auth/login', { email, password })).status, 400);
  assert.equal((await post('/api/auth/staff', { name: 'n'.repeat(101), email: 's@example.test', role: 'staff' }, token)).status, 400);
});

test('days that do not exist and ids that are none get a 400', async () => {
  const { token } = await api.createUser('staff');
  const issue = (await post('/api/issues', REPORT, token)).body;
  for (const range of ['from=2026-01-01&to=2026-02-31', 'to=2026-99-99', 'from=2026-02-31']) {
    assert.equal((await api.request('GET', `/api/issues/stats?${range}`, { token })).status, 400, range);
  }
  for (const json of [{ due_date: '2026-02-31' }, { liable_until: '2026-04-31' }]) {
    assert.equal((await api.request('PUT', `/api/issues/${issue.id}`, { token, json })).status, 400, JSON.stringify(json));
  }
  assert.equal((await api.request('GET', `/api/issues?assigned_to=${'-'.repeat(36)}`, { token })).status, 400);
});

test('an update with a photo is checked like one without', async () => {
  const { token } = await api.createUser('staff');
  const issue = (await post('/api/issues', REPORT, token)).body;
  const photo = new Blob([await makePhoto()], { type: 'image/jpeg' });
  const send = (fields) => {
    const form = new FormData();
    form.append('image', photo, 'a.jpg');
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    return api.request('PUT', `/api/issues/${issue.id}`, { token, form });
  };
  for (const wrong of [{ title: '' }, { latitude: '999' }, { status: 'Resolved', photo_url: 'javascript:alert(1)' }]) {
    assert.equal((await send(wrong)).status, 400, JSON.stringify(wrong));
  }
  const after = (await api.request('GET', `/api/issues/${issue.id}`, { token })).body;
  assert.equal(after.title, REPORT.title);
  assert.equal(after.status, 'Open');
  assert.equal(after.photo_url, null, 'the photo of a refused update is not kept');

  const right = await send({ status: 'Resolved', note: 'Filled', latitude: '12.9717' });
  assert.equal(right.status, 200, JSON.stringify(right.body));
  assert.ok(right.body.resolved_photo_url);
});

// ---------------------------------------------------------------- at the same moment

test('registering or adding a person several times at once makes one account', async () => {
  const email = 'double.tap@example.test';
  assert.deepEqual(statuses(await atOnce(5, () => post('/api/auth/register', { ...ACCOUNT, email }))), [201, 409, 409, 409, 409]);

  const { token } = await api.createUser('admin');
  const added = await atOnce(3, () => post('/api/auth/staff', { name: 'Ravi', email: 'officer@example.test', role: 'staff' }, token));
  assert.deepEqual(statuses(added), [201, 409, 409]);
  assert.equal(added.find((reply) => reply.status === 409).body.user.email, 'officer@example.test');
  assert.equal(await AuditEntry.count({ where: { action: 'staff.created' } }), 1);
});

test('twenty wrong passwords at once are still only five tries', async () => {
  const { email, user } = await api.createUser('citizen');
  const replies = await atOnce(20, (index) => post('/api/auth/login', { email, password: `wrong-password-${index}` }));
  assert.equal(replies.filter((reply) => reply.status === 401).length, 5);
  assert.equal(replies.filter((reply) => reply.body.code === 'ACCOUNT_LOCKED').length, 15);
  assert.equal((await post('/api/auth/login', { email, password: api.PASSWORD })).status, 429);
  assert.ok((await User.findByPk(user.id)).locked_until > new Date());
});

test('the right password on the fifth try signs in', async () => {
  const { email, user } = await api.createUser('citizen');
  for (let i = 0; i < 4; i += 1) await post('/api/auth/login', { email, password: 'wrong-password' });
  assert.equal((await post('/api/auth/login', { email, password: api.PASSWORD })).status, 200);
  const { failed_logins: failed, locked_until: locked } = await User.findByPk(user.id);
  assert.deepEqual({ failed, locked }, { failed: 0, locked: null });
});

test('asking for a code several times at once sends one message, and guessing at once gives five tries', async () => {
  const phone = '+919876500001';
  outbox.length = 0;
  assert.deepEqual(statuses(await atOnce(6, () => post('/api/auth/otp/request', { phone }))), [200, 429, 429, 429, 429, 429]);
  assert.equal(outbox.length, 1);
  const code = /^\d{6}/.exec(outbox[0].text)[0];

  const guess = (value) => post('/api/auth/otp/verify', { phone, code: value, name: 'Asha' });
  const wrong = await atOnce(30, (index) => guess(String((Number(code) + index + 1) % 1_000_000).padStart(6, '0')));
  assert.ok(wrong.every((reply) => reply.status === 400));
  assert.equal((await OtpCode.findOne({ where: { target: phone } })).attempts, 5);
  assert.match((await guess(code)).body.message, /Too many wrong codes/);
});

// ---------------------------------------------------------------- renewing a session

const signIn = async () => {
  const { email } = await api.createUser('citizen');
  return (await post('/api/auth/login', { email, password: api.PASSWORD })).body;
};
const refresh = (refreshToken) => post('/api/auth/refresh', { refreshToken });
const works = async (token) => (await api.request('GET', '/api/auth/me', { token })).status === 200;

test('a phone that lost the reply to a renewal can ask again, more than once', async () => {
  const { refreshToken } = await signIn();
  await refresh(refreshToken); // the reply never arrives
  await refresh(refreshToken); // nor does this one
  const third = await refresh(refreshToken);
  assert.equal(third.status, 200);
  assert.ok(await works(third.body.token));
  assert.equal((await refresh(third.body.refreshToken)).status, 200, 'and the session goes on');
});

test('two renewals at the same moment both succeed', async () => {
  const { refreshToken } = await signIn();
  const both = await atOnce(2, () => refresh(refreshToken));
  assert.deepEqual(statuses(both), [200, 200]);
  for (const { body } of both) assert.ok(await works(body.token));
});

test('a copied token used within the retry time is noticed at the next renewal', async () => {
  const { refreshToken } = await signIn();
  const owner = (await refresh(refreshToken)).body;
  const thief = (await refresh(refreshToken)).body;
  assert.ok(await works(thief.token));

  const next = await refresh(owner.refreshToken);
  assert.equal(next.status, 401);
  assert.match(next.body.message, /used from somewhere else/);
  assert.equal(await works(thief.token), false);
  assert.equal((await refresh(thief.refreshToken)).status, 401);
});

test('asking again does not extend the retry time', async () => {
  const { refreshToken, user } = await signIn();
  await refresh(refreshToken);
  const renewedAt = new Date(Date.now() - 119_000);
  await Session.update({ last_used_at: renewedAt }, { where: { user_id: user.id } });
  assert.equal((await refresh(refreshToken)).status, 200);
  const session = await Session.findOne({ where: { user_id: user.id }, order: [['last_used_at', 'DESC']] });
  assert.equal(session.last_used_at.getTime(), renewedAt.getTime());
});

test('a session that was signed out can not be renewed with the token before', async () => {
  const { refreshToken } = await signIn();
  const { body } = await refresh(refreshToken);
  await post('/api/auth/logout', { refreshToken: body.refreshToken });
  assert.equal((await refresh(refreshToken)).status, 401);
});

// ---------------------------------------------------------------- the day where the city is

test('just after midnight in India, today is the new day and yesterday is over', async () => {
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const [utcToday, indianToday, indianTomorrow] = [day(0), day(1), day(2)];
  process.env.TIME_ZONE = 'Asia/Kolkata';
  mock.timers.enable({ apis: ['Date'], now: Date.parse(`${utcToday}T19:50:00Z`) }); // 1:20 am in India
  try {
    const admin = await api.createUser('admin');
    const issue = await Issue.create({ title: 'Pipe leaking', description: 'Water', category: 'water_supply', latitude: 12.97, longitude: 77.59, user_id: admin.user.id });
    const change = (json, path = '') => api.request(path ? 'POST' : 'PUT', `/api/issues/${issue.id}${path}`, { token: admin.token, json });

    assert.equal((await change({ due_date: utcToday })).body.is_overdue, true);
    const overdue = await api.request('GET', '/api/issues?overdue=true', { token: admin.token });
    assert.deepEqual(overdue.body.map((row) => row.id), [issue.id]);
    assert.equal((await change({ due_date: indianToday })).body.is_overdue, false);

    assert.equal((await change({ agency: 'BWSSB', sent_on: indianTomorrow }, '/handover')).status, 400);
    assert.equal((await change({ agency: 'BWSSB', sent_on: indianToday }, '/handover')).status, 201);
  } finally {
    mock.timers.reset();
    process.env.TIME_ZONE = 'UTC';
  }
});
