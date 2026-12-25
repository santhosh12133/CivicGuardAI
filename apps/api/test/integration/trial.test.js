const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startTestServer } = require('../helpers/server');
const { makePhoto } = require('../helpers/photos');
const { AuditEntry, CityRecord, Issue, RiskModel, SiteVisit, Trial } = require('../../src/models');

// A fair trial: mixed lists, a seal that nobody can change, a blind second visit.

let api;
let admin;
let first;
let second;
let other;
let citizen;
let photo;
const day = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  api = await startTestServer();
  [admin, first, second, other, citizen] = [await api.createUser('admin'), await api.createUser('staff'), await api.createUser('staff'), await api.createUser('staff'), await api.createUser('citizen')];
  photo = await makePhoto({ bare: true });
});
after(async () => { await api.close(); });
beforeEach(async () => {
  for (const model of [SiteVisit, Trial, CityRecord, Issue, RiskModel, AuditEntry]) await model.destroy({ where: {} });
  // 60 places; the first 20 have the highest risk.
  await CityRecord.bulkCreate(Array.from({ length: 60 }, (_, i) => ({
    ref: `C${i}`, category: 'pothole', ward: i % 2 ? 'North' : 'South', address: `${i} Main Road`, latitude: 12.9 + i * 0.001, longitude: 77.6, filed_on: day(-130), closed: true, closed_on: day(-120),
    note: 'attended', reading: 'done', risk: i < 20 ? 0.9 - i / 1000 : 0.1, check_reason: i < 20 ? 'high_risk' : null,
  })));
  await CityRecord.create({ ref: 'fresh', category: 'pothole', ward: 'North', address: 'x', filed_on: day(-20), closed: true, closed_on: day(-10), risk: 0.99 });
  await CityRecord.create({ ref: 'nowhere', category: 'pothole', ward: 'North', filed_on: day(-130), closed: true, closed_on: day(-120), risk: 0.99 });
  await RiskModel.create({ payload: {}, metrics: { high: 0.6 } });
});

const call = (method, path, who, json) => api.request(method, path, { token: who?.token, json });
const ok = (reply, status = 200) => { assert.equal(reply.status, status, JSON.stringify(reply.body).slice(0, 300)); return reply.body; };
const SMALL = { name: 'Ward trial', ranked_sites: 10, random_sites: 10, second_sites: 4, working_days: 5 };
const start = async (fields = {}) => ok(await call('POST', '/api/trials', admin, { ...SMALL, engineer_id: first.user.id, second_engineer_id: second.user.id, ...fields }), 201);
const visit = (trial, number, fields, who = first, image = photo) => {
  const form = new FormData();
  for (const [key, value] of Object.entries({ latitude: 12.95, longitude: 77.6, ...fields })) form.append(key, String(value));
  if (image) form.append('image', new Blob([image], { type: 'image/jpeg' }), 'v.jpg');
  return api.request('POST', `/api/trials/${trial.id}/sites/${number}/visits`, { token: who?.token, form });
};

test('both lists are drawn from old closures and mixed; nobody is told which is which', async () => {
  const trial = await start();
  assert.equal(trial.sites.length, 20);
  assert.equal(trial.ranked_by, 'risk');
  assert.match(trial.seal, /^[0-9a-f]{64}$/);
  const stored = await Trial.findByPk(trial.id);
  const lists = stored.sealed.split('\n').slice(1).map((line) => line.split(';'));
  assert.equal(lists.filter(([, , list]) => list === 'ranked').length, 10);
  assert.ok(lists.filter(([, , list]) => list === 'ranked').every(([, ref]) => Number(ref.slice(1)) < 10)); // the ten highest risks
  assert.ok(!lists.some(([, ref]) => ref === 'fresh' || ref === 'nowhere'));
  assert.notDeepEqual(lists.map(([, , list]) => list), [...Array(10).fill('ranked'), ...Array(10).fill('random')]);

  // Not in the trial, its list, the record, the list to check, nor the log of actions.
  for (const who of [admin, first, second, other]) {
    const views = [ok(await call('GET', `/api/trials/${trial.id}`, who)), ok(await call('GET', '/api/trials', who)), ok(await call('GET', '/api/city/records?list=all&limit=100', who))];
    assert.ok(!/sealed"|"list"|secret/.test(JSON.stringify(views)), who.email);
    for (const site of views[0].sites) assert.equal('risk' in site || 'check_reason' in site || 'note' in site, false);
    assert.ok(!views[2].some((record) => trial.sites.some((site) => site.ref === record.ref)));
  }
  assert.ok(!JSON.stringify(ok(await call('GET', '/api/audit', admin))).includes('secret'));
  const site = await CityRecord.findOne({ where: { ref: trial.sites[0].ref } });
  assert.equal((await call('GET', `/api/city/records/${site.id}`, first)).status, 409);
});

test('the second engineer sees only their places, and never the first answer', async () => {
  const trial = await start();
  const mine = ok(await call('GET', `/api/trials/${trial.id}`, second)).sites;
  assert.equal(mine.length, 4);
  const { number } = mine[0];
  assert.equal((await visit(trial, number, { result: 'damage' }, other)).status, 403);
  assert.equal((await visit(trial, number, { result: 'damage' }, citizen)).status, 403);
  ok(await visit(trial, number, { result: 'damage' }), 201);
  assert.equal((await visit(trial, number, { result: 'no_damage' })).status, 409); // not twice
  const seen = ok(await call('GET', `/api/trials/${trial.id}`, second)).sites[0];
  assert.deepEqual([seen.visited, seen.visit], [false, null]);
  assert.equal(ok(await call('GET', `/api/trials/${trial.id}`, admin)).sites.find((site) => site.number === number).visit, null);
  ok(await visit(trial, number, { result: 'no_damage' }, second), 201);
  const outside = trial.sites.find((site) => !mine.some((item) => item.number === site.number));
  assert.equal((await visit(trial, outside.number, { result: 'damage' }, second)).status, 404);
  assert.equal(await Issue.count(), 1); // the second visit opens nothing
});

test('from start to report: days, faults, the seal, both lists and the pass marks', async () => {
  const trial = await start();
  const lists = new Map((await Trial.findByPk(trial.id)).sealed.split('\n').slice(1).map((line) => line.split(';')).map(([number, , list]) => [Number(number), list]));
  let failures = 0;
  for (const site of trial.sites) {
    const damage = lists.get(site.number) === 'ranked' ? failures < 6 : false;
    if (damage) failures += 1;
    ok(await visit(trial, site.number, { result: damage ? 'damage' : 'no_damage' }), 201);
  }
  const again = ok(await call('GET', `/api/trials/${trial.id}`, second)).sites;
  for (const site of again) {
    const before = await SiteVisit.findOne({ where: { second: false }, include: [{ association: 'trial_site', where: { trial_id: trial.id, number: site.number } }] });
    ok(await visit(trial, site.number, { result: before.result }, second), 201);
  }
  ok(await call('PUT', `/api/trials/${trial.id}/days`, first, { day: day(0), used: true, note: 'Rain until noon' }));
  assert.equal((await call('PUT', `/api/trials/${trial.id}/days`, first, { day: day(2), used: true })).status, 400);
  const withFault = ok(await call('POST', `/api/trials/${trial.id}/faults`, first, { day: day(0), what: 'Photo did not upload at first', day_lost: false }), 201);
  ok(await call('PUT', `/api/trials/${trial.id}/faults/${withFault.faults[0].id}`, first, { fixed: 'Second try worked' }));
  const issue = await Issue.findOne();
  ok(await call('POST', `/api/issues/${issue.id}/notice`, first, { kind: 'city', to: 'City repair crew', text: 'Please repair' }), 201);

  assert.equal((await call('POST', `/api/trials/${trial.id}/finish`, first, {})).status, 403);
  const report = ok(await call('POST', `/api/trials/${trial.id}/finish`, admin, {}));
  const { outcome } = report;
  assert.deepEqual([outcome.lists.ranked, outcome.lists.random, outcome.lists.more_per_100], [{ judged: 10, failed: 6, per_100: 60 }, { judged: 10, failed: 0, per_100: 0 }, 60]);
  assert.equal(outcome.lists.by_chance, 0.0054);
  const marks = Object.fromEntries(outcome.marks.map((mark) => [mark.id, [mark.reached, mark.needed, mark.passed]]));
  assert.deepEqual(marks, { days_used: [1, 4, false], clear_sites: [20, 17, true], days_lost: [0, 0, true], second_agrees: [4, 4, true], sent_on: [1, 1, true] });
  assert.equal(outcome.passed, false); // one day of use is not four
  // Anyone can check that the lists are the ones from the first day.
  assert.equal(crypto.createHash('sha256').update(report.sealed).digest('hex'), trial.seal);
  assert.ok(report.sites.every((site) => ['ranked', 'random'].includes(site.list)));

  assert.equal((await call('PUT', `/api/trials/${trial.id}/days`, first, { day: day(0), used: true })).status, 409);
  assert.equal((await visit(trial, 1, { result: 'damage' })).status, 409);
  const log = (await AuditEntry.findAll()).map((entry) => entry.action);
  assert.ok(log.includes('trial.started') && log.includes('trial.finished'));
});

test('ending early needs a reason', async () => {
  const trial = await start();
  const refused = await call('POST', `/api/trials/${trial.id}/finish`, admin, {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /20 places have not been visited/);
  const done = ok(await call('POST', `/api/trials/${trial.id}/finish`, admin, { reason: 'Heavy rain' }));
  assert.deepEqual([done.finish_reason, done.outcome.passed, done.outcome.lists.more_per_100], ['Heavy rain', false, null]);
});

test('what can not be started', async () => {
  const refused = async (fields, status, pattern) => {
    const reply = await call('POST', '/api/trials', admin, { ...SMALL, ...fields });
    assert.equal(reply.status, status, JSON.stringify(reply.body));
    assert.match(JSON.stringify(reply.body), pattern);
  };
  await refused({ ranked_sites: 200 }, 409, /Not enough places/);
  await refused({ wards: ['Nowhere'] }, 409, /0 of 20/);
  await refused({ name: 'x' }, 400, /3 to 120/);
  await refused({ engineer_id: citizen.user.id }, 400, /staff members/);
  await refused({ engineer_id: first.user.id, second_engineer_id: first.user.id }, 400, /somebody else/);
  assert.equal((await call('POST', '/api/trials', first, SMALL)).status, 403);
  assert.equal((await call('GET', '/api/trials', citizen)).status, 403);
  assert.equal(await Trial.count(), 0);
});

test('two trials never share a place, even when started at once; one ward only when asked', async () => {
  const [one, two] = await Promise.all([start(), start({ name: 'Second trial' })]);
  assert.equal(new Set([...one.sites, ...two.sites].map((site) => site.ref)).size, 40);
  const north = await start({ name: 'North', wards: ['north'], ranked_sites: 3, random_sites: 3, second_sites: 0 });
  assert.ok(north.sites.every((site) => site.ward === 'North'));
});

test('without a prediction the first list follows the notes and the history', async () => {
  await RiskModel.destroy({ where: {} });
  await CityRecord.update({ check_reason: 'still_to_do' }, { where: { ref: ['C50', 'C51', 'C52'] } });
  const trial = await start({ ranked_sites: 3, random_sites: 3, second_sites: 1 });
  assert.equal(trial.ranked_by, 'notes');
  const ranked = (await Trial.findByPk(trial.id)).sealed.split('\n').slice(1).filter((line) => line.endsWith(';ranked')).map((line) => line.split(';')[1]).sort();
  assert.deepEqual(ranked, ['C50', 'C51', 'C52']);
});
