const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/server');
const { makePhoto, issueForm } = require('../helpers/photos');
const { Issue, IssueUpdate, User } = require('../../src/models');

// Staff review of doubtful evidence, and the reports that may describe the
// same problem.

const SPOT = { lat: 12.9756, lon: 77.6066 };
// Metres north of SPOT.
const north = (metres) => ({ lat: SPOT.lat + metres / 111_320, lon: SPOT.lon });
// Metres east of SPOT (a degree of longitude is shorter away from the equator).
const east = (metres) => ({ lat: SPOT.lat, lon: SPOT.lon + metres / (111_320 * Math.cos((SPOT.lat * Math.PI) / 180)) });

let api;
let citizen;
let staff;

before(async () => {
  api = await startTestServer();
  citizen = await api.createUser('citizen');
  staff = await api.createUser('staff');
});
after(async () => { await api.close(); });
beforeEach(async () => {
  await IssueUpdate.destroy({ where: {} });
  await Issue.destroy({ where: {} });
});

const report = async (at = SPOT, overrides = {}) => {
  const res = await api.request('POST', '/api/issues', {
    token: citizen.token,
    json: {
      title: 'Pothole', description: 'Deep', category: 'pothole', latitude: at.lat, longitude: at.lon,
      photo_url: 'https://images.example.test/a.jpg', ...overrides,
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const reportPhoto = async (fixture, at = SPOT, category = 'pothole') => {
  const form = issueForm({ photo: await makePhoto({ fixture, gps: at }), ...at });
  form.append('category', category);
  const res = await api.request('POST', '/api/issues', { token: citizen.token, form });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const update = (who, id, json) => api.request('PUT', `/api/issues/${id}`, { token: who.token, json });
const get = async (id, who) => (await api.request('GET', `/api/issues/${id}`, { token: who?.token })).body;

// ---------------- review ----------------

test('staff clear the review flag; who did it and why it was flagged are kept', async () => {
  const issue = await report();
  assert.equal(issue.needs_review, true);

  const res = await update(staff, issue.id, { needs_review: false });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.needs_review, false);
  assert.deepEqual(res.body.reviewer, { id: staff.user.id, name: staff.user.name });
  assert.ok(Math.abs(Date.now() - new Date(res.body.reviewed_at).getTime()) < 60_000);
  assert.deepEqual(res.body.review_reasons, ['remote_photo']);

  const queue = await api.request('GET', '/api/issues?needs_review=true', { token: staff.token });
  assert.deepEqual(queue.body, []);
  const stats = await api.request('GET', '/api/issues/stats', { token: staff.token });
  assert.equal(stats.body.needsReview, 0);
  // The citizen's app stops saying the report is being checked.
  assert.equal((await get(issue.id, citizen)).needs_review, false);
  assert.equal(res.body.updates.length, 1, 'a review is internal, not a timeline entry');
});

test('staff can put a report back in the review queue', async () => {
  const issue = await report();
  await update(staff, issue.id, { needs_review: false });
  const res = await update(staff, issue.id, { needs_review: true });
  assert.equal(res.body.needs_review, true);
  assert.deepEqual(res.body.review_reasons, ['remote_photo', 'flagged_by_staff']);
  assert.equal(res.body.reviewer, null);
  assert.equal(res.body.reviewed_at, null);

  const again = await update(staff, issue.id, { needs_review: true });
  assert.deepEqual(again.body.review_reasons, ['remote_photo', 'flagged_by_staff'], 'the reason is not repeated');
});

test('a review can be sent together with a photo, as form fields', async () => {
  const issue = await report();
  const form = new FormData();
  form.append('needs_review', 'false');
  form.append('status', 'Resolved');
  form.append('image', new Blob([await makePhoto()], { type: 'image/jpeg' }), 'fixed.jpg');
  const res = await api.request('PUT', `/api/issues/${issue.id}`, { token: staff.token, form });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.needs_review, false);
});

test('only staff can review, and only with true or false', async () => {
  const issue = await report();
  assert.equal((await update(citizen, issue.id, { needs_review: false })).status, 403);
  for (const value of ['maybe', null, 0, '']) {
    assert.equal((await update(staff, issue.id, { needs_review: value })).status, 400, String(value));
  }
  assert.equal((await get(issue.id, staff)).needs_review, true);
});

test('a review survives the removal of the reviewer\'s account', async () => {
  const issue = await report();
  const temp = await api.createUser('staff');
  await update(temp, issue.id, { needs_review: false });
  await User.destroy({ where: { id: temp.user.id } });
  const after = await get(issue.id, staff);
  assert.equal(after.needs_review, false);
  assert.equal(after.reviewer, null);
  assert.ok(after.reviewed_at);
});

test('citizens and the public see the flag but not the evidence, reasons, reviewer or duplicates', async () => {
  const issue = await reportPhoto('pothole.jpg');
  await reportPhoto('pothole.jpg');
  await update(staff, issue.id, { needs_review: false });
  for (const who of [citizen, undefined]) {
    const list = (await api.request('GET', '/api/issues', { token: who?.token })).body;
    for (const seen of [await get(issue.id, who), ...list]) {
      assert.equal(typeof seen.needs_review, 'boolean');
      for (const field of ['evidence', 'review_reasons', 'reviewed_by', 'reviewed_at', 'reviewer', 'possible_duplicates']) {
        assert.equal(seen[field], undefined, `${field} leaked`);
      }
    }
  }
});

// ---------------- possible duplicates ----------------

const duplicatesOf = async (id) => (await get(id, staff)).possible_duplicates;

test('unresolved reports of the same kind within 50 m are listed, nearest first', async () => {
  const issue = await report(SPOT);
  const far = await report(north(45), { title: '45 m north' });
  const near = await report(east(20), { title: '20 m east' });
  await report(north(60), { title: '60 m away' });
  await report(east(60), { title: '60 m east' });
  await report(SPOT, { title: 'Other kind', category: 'streetlight' });
  const fixed = await report(SPOT, { title: 'Already fixed' });
  await update(staff, fixed.id, { status: 'Resolved' });

  const found = await duplicatesOf(issue.id);
  assert.deepEqual(found.map((d) => d.id), [near.id, far.id]);
  assert.ok(Math.abs(found[0].distance_m - 20) <= 1, `distance ${found[0].distance_m}`);
  assert.equal(found[0].nearby, true);
  assert.equal(found[0].similar_photo, false);
  assert.equal(found[0].status, 'Open');
});

test('a reused photo is found anywhere in the city, whatever its status, and comes first', async () => {
  const original = await reportPhoto('pothole.jpg', north(3000));
  await update(staff, original.id, { status: 'Resolved' });
  const neighbour = await report(east(5));
  const reused = await reportPhoto('pothole.jpg');

  const found = await duplicatesOf(reused.id);
  assert.deepEqual(found.map((d) => d.id), [original.id, neighbour.id]);
  assert.equal(found[0].similar_photo, true);
  assert.equal(found[0].nearby, false);
  assert.equal(found[0].status, 'Resolved');
});

test('two people reporting the same spot is not suspicious in itself', async () => {
  await reportPhoto('pothole.jpg');
  const second = await reportPhoto('streetlight.jpg');
  assert.equal(second.needs_review, false);
  assert.equal((await duplicatesOf(second.id)).length, 1);
});

test('hashes in an unexpected format are skipped, not an error', async () => {
  const old = await report(north(500));
  await Issue.update({ phash: 'not-a-hash' }, { where: { id: old.id } });
  const issue = await reportPhoto('pothole.jpg');
  assert.equal(issue.needs_review, false);
  assert.deepEqual(await duplicatesOf(issue.id), []);
  assert.deepEqual(await duplicatesOf(old.id), []);
});
