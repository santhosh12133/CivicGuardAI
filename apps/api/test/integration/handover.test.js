const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { AuditEntry, Handover, Issue, IssueUpdate, Notification, RepairCheck } = require('../../src/models');

// An issue that belongs to another agency stays open until they confirm the
// repair with a photo.

let api;
let staff;
let citizen;
let photo;

before(async () => {
  api = await startTestServer();
  staff = await api.createUser('staff');
  citizen = await api.createUser('citizen');
  photo = await makePhoto({ bare: true });
});
after(async () => { await api.close(); });
beforeEach(async () => { for (const model of [Handover, IssueUpdate, Issue, AuditEntry]) await model.destroy({ where: {} }); });

const call = (method, path, who, json) => api.request(method, path, { token: who?.token, json });
const ok = (reply, status = 200) => { assert.equal(reply.status, status, JSON.stringify(reply.body)); return reply.body; };
const report = async () => ok(await call('POST', '/api/issues', citizen, { title: 'Manhole', description: 'Open', category: 'drainage', latitude: 12.97, longitude: 77.59 }), 201);
const handOver = (id, json = { agency: 'BWSSB' }, who = staff) => call('POST', `/api/issues/${id}/handover`, who, json);
const confirm = (id, { image = photo, note } = {}) => {
  const form = new FormData();
  if (note) form.append('note', note);
  if (image) form.append('image', new Blob([image], { type: 'image/jpeg' }), 'done.jpg');
  return api.request('POST', `/api/issues/${id}/handover/confirm`, { token: staff.token, form });
};

test('handed over with their number, closed only by their confirmation with a photo', async () => {
  const { id } = await report();
  const sent = ok(await handOver(id, { agency: ' BWSSB ', reference: 'W/2026/118', note: 'Mailed' }), 201);
  assert.deepEqual([sent.status, sent.responsible.type, sent.responsible.name], ['In Progress', 'agency', 'BWSSB']);
  assert.deepEqual([sent.handovers[0].agency, sent.handovers[0].reference, sent.handovers[0].outcome], ['BWSSB', 'W/2026/118', null]);

  const early = await call('PUT', `/api/issues/${id}`, staff, { status: 'Resolved' });
  assert.equal(early.status, 409);
  assert.match(early.body.message, /BWSSB has this issue/);
  assert.equal((await confirm(id, { image: null })).status, 400);
  assert.equal((await handOver(id, { agency: 'BDA' })).status, 409);

  const done = ok(await confirm(id, { note: 'New cover' }));
  assert.deepEqual([done.status, done.handovers[0].outcome, Boolean(done.resolved_photo_url)], ['Resolved', 'confirmed', true]);
  assert.deepEqual(done.repair_checks.map((check) => check.kind).sort(), ['day_30', 'day_90']); // their repair is watched as well
  assert.equal((await confirm(id)).status, 409);

  // Everyone can follow it, but not who said what inside.
  const open = ok(await call('GET', `/api/issues/${id}`));
  assert.deepEqual(open.updates.map((update) => update.note).filter(Boolean), [
    'Passed to BWSSB, their number W/2026/118. It stays open until they confirm the repair with a photo.', 'BWSSB confirmed the repair. New cover',
  ]);
  assert.equal('handovers' in open, false);
  assert.ok((await Notification.count({ where: { issue_id: id } })) >= 2);
  assert.deepEqual((await AuditEntry.findAll({ order: [['created_at', 'ASC']] })).map((entry) => entry.action), ['handover.sent', 'handover.confirmed']);
});

test('their number can be added later, and they can send it back', async () => {
  const { id } = await report();
  ok(await handOver(id), 201);
  assert.equal(ok(await call('PUT', `/api/issues/${id}/handover`, staff, { reference: 'X-1' })).handovers[0].reference, 'X-1');
  const back = ok(await call('POST', `/api/issues/${id}/handover/return`, staff, { note: 'Belongs to BDA' }));
  assert.deepEqual([back.status, back.responsible, back.handovers[0].outcome], ['In Progress', null, 'returned']);
  ok(await handOver(id, { agency: 'BDA' }), 201);
  assert.equal(await Handover.count({ where: { issue_id: id } }), 2);
  ok(await call('POST', `/api/issues/${id}/handover/return`, staff, {}));
  ok(await call('PUT', `/api/issues/${id}`, staff, { status: 'Resolved' })); // with nobody else any more
});

test('who may, and what is refused', async () => {
  const { id } = await report();
  assert.equal((await handOver(id, undefined, citizen)).status, 403);
  assert.equal((await handOver(id, undefined, null)).status, 401);
  assert.equal((await handOver(id, { agency: 'B' })).status, 400);
  assert.equal((await handOver(id, { agency: 'BDA', sent_on: '2050-01-01' })).status, 400);
  assert.equal((await handOver('00000000-0000-4000-8000-000000000000')).status, 404);
  assert.equal((await call('PUT', `/api/issues/${id}/handover`, staff, { reference: 'x' })).status, 409);
  ok(await call('PUT', `/api/issues/${id}`, staff, { status: 'Resolved' }));
  assert.equal((await handOver(id)).status, 409);
});

test('two people at once: one hand-over, one confirmation, one set of visits', async () => {
  const { id } = await report();
  const sent = await Promise.all([1, 2, 3, 4].map(() => handOver(id)));
  assert.deepEqual(sent.map((reply) => reply.status).sort(), [201, 409, 409, 409]);
  const done = await Promise.all([1, 2, 3].map(() => confirm(id)));
  assert.deepEqual(done.map((reply) => reply.status).sort(), [200, 409, 409]);
  assert.equal(await RepairCheck.count({ where: { issue_id: id } }), 2);
});

test('a draft letter can be rejected with a reason; approving it is recorded as before', async () => {
  const { id } = await report();
  const decide = (json) => call('POST', `/api/issues/${id}/notice`, staff, { kind: 'city', to: 'City repair crew', text: 'x', ...json });
  assert.equal((await decide({ decision: 'rejected' })).status, 400);
  ok(await decide({ decision: 'rejected', reason: 'Wrong place' }), 201);
  ok(await decide({}), 201);
  assert.deepEqual((await AuditEntry.findAll({ order: [['created_at', 'ASC']] })).map((entry) => [entry.action, entry.details.reason || entry.details.text]), [['notice.rejected', 'Wrong place'], ['notice.sent', 'x']]);
  assert.match(ok(await call('GET', `/api/issues/${id}/notice?lang=kn`, staff)).body, /[\u0c80-\u0cff]/);
  assert.equal((await call('GET', `/api/issues/${id}/notice?lang=fr`, staff)).status, 400);
});
