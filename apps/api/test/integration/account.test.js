const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto, issueForm } = require('../helpers/photos');
const {
  AuditEntry, Issue, IssueSupport, IssueUpdate, Notification, OtpCode, Photo, Session, User,
} = require('../../src/models');
const { cleanUp } = require('../../src/services/maintenance');

// "Download my data", "Delete my account", and the log of what staff do.

const SPOT = { lat: 12.9756, lon: 77.6066 };
let api;
let staff;
let admin;

before(async () => {
  api = await startTestServer();
  staff = await api.createUser('staff');
  admin = await api.createUser('admin');
});
after(async () => { await api.close(); });

const report = async (who, title, extra = {}) => {
  const res = await api.request('POST', '/api/issues', {
    token: who.token,
    json: { title, description: 'Details', latitude: SPOT.lat, longitude: SPOT.lon, ...extra },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const reportPhoto = async (who, fixture = 'pothole.jpg') => {
  const res = await api.request('POST', '/api/issues', {
    token: who.token,
    form: issueForm({ photo: await makePhoto({ fixture, gps: SPOT }), ...SPOT }),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const update = (who, id, json) => api.request('PUT', `/api/issues/${id}`, { token: who.token, json });
const support = (who, id) => api.request('POST', `/api/issues/${id}/support`, { token: who.token });
const remove = (who, json) => api.request('DELETE', '/api/account', { token: who.token, json });

// ---------------- my data ----------------

test('the export has everything about the person and nothing about anyone else', async () => {
  const asha = await api.createUser('citizen');
  const ravi = await api.createUser('citizen');
  const mine = await reportPhoto(asha);
  const theirs = await report(ravi, 'Ravi reported this');
  await support(asha, theirs.id);
  await update(staff, mine.id, { note: 'We are on it' });

  const res = await api.request('GET', '/api/account/export', { token: asha.token });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /civicfix-my-data\.json/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.body.account.email, asha.email);
  assert.deepEqual(res.body.account.signs_in_with, ['password']);
  assert.deepEqual(res.body.reports.map((r) => r.id), [mine.id]);
  assert.ok(res.body.reports[0].photo_taken_at);
  assert.deepEqual(res.body.supported_reports.map((r) => r.title), ['Ravi reported this']);
  assert.equal(res.body.notifications[0].body, 'We are on it');
  assert.equal(res.body.sign_ins.length, 1);

  const text = JSON.stringify(res.body);
  assert.ok(!text.includes(ravi.email) && !text.includes(ravi.user.name));
  const user = await User.findByPk(asha.user.id);
  assert.ok(!text.includes(user.password), 'no password hash');
  assert.ok(!/refresh_token|code_hash|phash|review_reasons/.test(text), 'no secrets or internal notes');
  assert.equal((await api.request('GET', '/api/account/export')).status, 401);
});

test('the download link works once, without signing in, and only for a short time', async () => {
  const asha = await api.createUser('citizen');
  const link = async () => (await api.request('POST', '/api/account/export-link', { token: asha.token })).body;
  const { url, expiresIn } = await link();
  assert.equal(expiresIn, 120);
  const path = new URL(url).pathname;

  // Opened twice at once: only one gets the file.
  const both = await Promise.all([api.request('GET', path), api.request('GET', path)]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 410]);
  assert.equal(both.find((res) => res.status === 200).body.account.email, asha.email);

  const second = new URL((await link()).url).pathname;
  await OtpCode.update({ expires_at: new Date(Date.now() - 1000) }, { where: { purpose: 'data_export' } });
  assert.equal((await api.request('GET', second)).status, 410);
  assert.equal((await api.request('GET', '/api/account/export/made-up-code')).status, 410);
  assert.equal((await api.request('POST', '/api/account/export-link')).status, 401);
});

// ---------------- delete my account ----------------

test('deleting an account removes the person and keeps their reports without a name', async () => {
  const asha = await api.createUser('citizen');
  const ravi = await api.createUser('citizen');
  const kept = await reportPhoto(asha);
  const theirs = await report(ravi, 'Supported by Asha');
  await support(asha, theirs.id);
  await support(staff, theirs.id);
  await update(staff, kept.id, { note: 'hello' });

  assert.equal((await remove(asha, {})).status, 400, 'needs the password');
  assert.equal((await remove(asha, { password: 'wrong' })).status, 400);
  assert.equal((await remove(asha, { password: { $ne: '' } })).status, 400);
  assert.equal((await remove(asha, { confirm: 'DELETE' })).status, 400, 'the word is not enough when there is a password');
  const res = await remove(asha, { password: api.PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));

  const gone = { where: { user_id: asha.user.id } };
  assert.equal(await User.findByPk(asha.user.id), null);
  for (const model of [Session, Notification, IssueSupport, Issue, IssueUpdate]) {
    assert.equal(await model.count(gone), 0, model.name);
  }
  assert.equal((await Issue.findByPk(theirs.id)).support_count, 1, 'only the staff member is left');

  const issue = await api.request('GET', `/api/issues/${kept.id}`, { token: staff.token });
  assert.equal(issue.status, 200);
  assert.equal(issue.body.reporter, null);
  assert.equal((await fetch(kept.photo_url)).status, 200);

  assert.equal((await api.request('GET', '/api/auth/me', { token: asha.token })).status, 401);
  assert.equal((await api.request('POST', '/api/auth/login', { json: { email: asha.email, password: api.PASSWORD } })).status, 401);
  // The address is free again.
  const again = await api.request('POST', '/api/auth/register', { json: { name: 'Asha', email: asha.email, password: 'a-new-password' } });
  assert.equal(again.status, 201);
  assert.equal((await api.request('GET', '/api/issues?mine=true', { token: again.body.token })).body.length, 0);
});

test('with delete_reports, only reports that nobody has started on or supports are deleted', async () => {
  const asha = await api.createUser('citizen');
  const ravi = await api.createUser('citizen');
  const untouched = await reportPhoto(asha, 'streetlight.jpg');
  const started = await report(asha, 'Started');
  const assigned = await report(asha, 'Assigned');
  const supported = await report(asha, 'Supported');
  const reopened = await report(asha, 'Reopened');
  const answered = await report(asha, 'Answered');
  await update(staff, started.id, { status: 'In Progress' });
  // Open again, but with a history that others rely on.
  await update(staff, reopened.id, { status: 'Resolved' });
  await update(staff, reopened.id, { status: 'Open' });
  await update(staff, answered.id, { note: 'Tender under way' });
  await update(staff, assigned.id, { assigned_to: staff.user.id });
  await support(ravi, supported.id);

  assert.equal((await remove(asha, { password: api.PASSWORD, delete_reports: true })).status, 200);
  assert.equal(await Issue.findByPk(untouched.id), null);
  assert.equal(await Photo.count({ where: { name: untouched.photo_url.split('/').pop() } }), 0);
  for (const issue of [started, assigned, supported, reopened, answered]) {
    assert.equal((await Issue.findByPk(issue.id)).user_id, null, issue.title);
  }
});

test('an account without a password is deleted by typing DELETE', async () => {
  const user = await User.create({ name: 'Phone Person', phone: '+919811111111', role: 'citizen' });
  await OtpCode.create({ purpose: 'phone_login', target: user.phone, code_hash: 'x', expires_at: new Date() });
  const { startSession } = require('../../src/services/sessions');
  const { token } = await startSession(user, undefined, 'phone');
  assert.equal((await remove({ token }, { confirm: 'delete' })).status, 400);
  assert.equal((await remove({ token }, { confirm: 'DELETE' })).status, 200);
  assert.equal(await OtpCode.count({ where: { target: '+919811111111' } }), 0);
});

test('staff cannot delete themselves out of the system', async () => {
  for (const who of [staff, admin]) assert.equal((await remove(who, { password: api.PASSWORD })).status, 403);
  assert.equal((await api.request('DELETE', '/api/account', { json: { password: 'x' } })).status, 401);
});

// ---------------- audit log ----------------

const log = async (query = '', who = admin) => api.request('GET', `/api/audit${query}`, { token: who.token });

test('account management is recorded, without passwords', async () => {
  await AuditEntry.destroy({ where: {} });
  const created = await api.request('POST', '/api/auth/staff', { token: admin.token, json: { name: 'New Officer', email: 'new.officer@example.test', role: 'staff' } });
  const { id } = created.body.user;
  await api.request('PATCH', `/api/auth/users/${id}`, { token: admin.token, json: { role: 'admin' } });
  await api.request('PATCH', `/api/auth/users/${id}`, { token: admin.token, json: { role: 'admin' } });
  const reset = await api.request('POST', `/api/auth/users/${id}/reset-password`, { token: admin.token });

  const res = await log();
  assert.equal(res.headers.get('x-total-count'), '3', 'setting the same role again is not an event');
  assert.deepEqual(res.body.map((entry) => entry.action), ['staff.password_reset', 'staff.role_changed', 'staff.created']);
  assert.deepEqual(res.body[1].details, { from: 'staff', to: 'admin' });
  assert.deepEqual(res.body[1].actor, { id: admin.user.id, name: admin.user.name });
  assert.deepEqual(res.body[1].target, { type: 'account', id, label: 'New Officer' });
  const text = JSON.stringify(res.body);
  assert.ok(!text.includes(created.body.temporaryPassword) && !text.includes(reset.body.temporaryPassword));
});

test('internal changes to issues and deletions are recorded', async () => {
  await AuditEntry.destroy({ where: {} });
  const asha = await api.createUser('citizen');
  const issue = await report(asha, 'To be deleted');
  await update(staff, issue.id, { priority: 'high', assigned_to: staff.user.id });
  await update(staff, issue.id, { priority: 'high' });
  await update(staff, issue.id, { needs_review: false });
  await update(staff, issue.id, { status: 'In Progress' }); // on the public timeline instead
  await api.request('DELETE', `/api/issues/${issue.id}`, { token: admin.token });

  const entries = (await log()).body;
  assert.deepEqual(entries.map((entry) => entry.action), ['issue.deleted', 'issue.reviewed', 'issue.triaged']);
  assert.equal(entries[0].target.label, 'To be deleted');
  assert.equal(entries[0].details.status, 'In Progress');
  assert.deepEqual(entries[2].details, {
    priority: { from: 'normal', to: 'high' },
    assigned_to: { from: null, to: staff.user.id },
  });
  assert.equal(entries[2].actor.name, staff.user.name);
  assert.deepEqual((await log('?action=issue.reviewed')).body.length, 1);
  assert.equal((await log('?limit=1&offset=2')).body[0].action, 'issue.triaged');
});

test('a deleted account leaves only the fact that it happened', async () => {
  await AuditEntry.destroy({ where: {} });
  const asha = await api.createUser('citizen');
  await remove(asha, { password: api.PASSWORD });
  const [entry] = (await log()).body;
  assert.equal(entry.action, 'account.deleted');
  assert.equal(entry.actor, null);
  assert.ok(!JSON.stringify(entry).includes(asha.user.id) && !JSON.stringify(entry).includes(asha.user.name));
});

test('the log survives the account that made it, and only admins can read it', async () => {
  await AuditEntry.destroy({ where: {} });
  const temp = await api.createUser('admin');
  await api.request('POST', '/api/auth/staff', { token: temp.token, json: { name: 'X', email: 'x.officer@example.test', role: 'staff' } });
  await User.destroy({ where: { id: temp.user.id } });
  assert.deepEqual((await log()).body[0].actor, { id: null, name: temp.user.name });

  assert.equal((await log('', staff)).status, 403);
  assert.equal((await api.request('GET', '/api/audit')).status, 401);
  assert.equal((await log('?action=nonsense')).status, 400);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await api.request(method, '/api/audit', { token: admin.token })).status, 404, method);
  }
});

// ---------------- housekeeping ----------------

test('old codes and ended sessions are cleaned up; anything usable stays', async () => {
  const day = 24 * 60 * 60 * 1000;
  const asha = await api.createUser('citizen');
  await OtpCode.destroy({ where: {} });
  await OtpCode.create({ purpose: 'phone_login', target: 'old', code_hash: 'a', expires_at: new Date(Date.now() - 2 * day) });
  await OtpCode.create({ purpose: 'phone_login', target: 'new', code_hash: 'b', expires_at: new Date(Date.now() + 60_000) });
  const row = (over) => ({ user_id: asha.user.id, method: 'password', expires_at: new Date(Date.now() + day), last_used_at: new Date(), ...over });
  await Session.create(row({ refresh_token_hash: 'ended-long-ago', revoked_at: new Date(Date.now() - 31 * day) }));
  await Session.create(row({ refresh_token_hash: 'ended-yesterday', revoked_at: new Date(Date.now() - day) }));
  await Session.create(row({ refresh_token_hash: 'expired-long-ago', expires_at: new Date(Date.now() - 31 * day) }));

  const removed = await cleanUp();
  assert.equal(removed.codes, 1);
  assert.equal(removed.sessions, 2);
  assert.equal(await Session.count({ where: { user_id: asha.user.id } }), 2);
  assert.equal((await api.request('GET', '/api/auth/me', { token: asha.token })).status, 200);
});
