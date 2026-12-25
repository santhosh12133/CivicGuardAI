const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { scoreContractors } = require('../../src/services/contractors');
const { judge, suggestedPriority } = require('../../src/services/urgency');
const { judgeMonth } = require('../../src/services/risk');
const { chanceOf, compareLists, seal, summarise } = require('../../src/services/trials');
const { sameWardsFor } = require('../../src/services/wards');
const { draftCase, draftNotice } = require('../../src/services/drafts');

// The sums behind scores, suggestions and the trial, on numbers worked out by hand.

const repairs = (contractor, count, failed, earlier = 0) =>
  Array.from({ length: count }, (_, i) => ({ contractor, category: 'pothole', failed: i < failed, earlier: String(earlier) }));

test('contractor score: nothing below 100 checked repairs', () => {
  const [line] = scoreContractors(repairs('Example Constructions', 99, 40));
  assert.deepEqual([line.score, line.needed, line.checked], [null, 1, 99]);
  assert.equal(line.failed, undefined);
  assert.notEqual(scoreContractors(repairs('Example Constructions', 100, 40))[0].score, null);
});

test('contractor score: bad roads are not the contractor\'s fault', () => {
  // Both repair good and bad roads equally well; B only gets more bad roads.
  const rows = [
    ...repairs('A Works', 180, 18, 0), ...repairs('A Works', 20, 10, 5),
    ...repairs('B Works', 20, 2, 0), ...repairs('B Works', 180, 90, 5),
  ];
  const scores = Object.fromEntries(scoreContractors(rows).map((line) => [line.name, line]));
  assert.ok(scores['B Works'].failed > 3 * scores['A Works'].failed);
  assert.ok(Math.abs(scores['A Works'].score - scores['B Works'].score) <= 3);
  assert.deepEqual([scores['A Works'].verdict, scores['B Works'].verdict], ['as_expected', 'as_expected']);
});

test('contractor score: a contractor whose repairs fail more on the same roads is on top of the list', () => {
  const rows = [...repairs('Good Works', 200, 10, 1), ...repairs('BAD WORKS', 100, 50, 1), ...repairs('Bad Works', 60, 30, 1)];
  const [first, second] = scoreContractors(rows);
  assert.deepEqual([first.name, first.verdict, first.checked], ['BAD WORKS', 'worse', 160]); // one contractor, whatever the capitals
  assert.deepEqual([second.name, second.verdict], ['Good Works', 'better']);
  assert.ok(first.score < 50 && second.score > 50);
  assert.deepEqual(scoreContractors([]), []);
});

const FACTS = { category: 'pothole', support_count: 0, school: null, hospital: null, bus_stop: null, failed_repairs: 0, earlier: 0, growth: false, liable_days: null, age_days: 0 };
test('urgency: a school, a bus stop and a liability about to end count, with reasons', () => {
  const plain = judge(FACTS);
  assert.equal(suggestedPriority(plain.points), 'normal');
  const near = judge({ ...FACTS, school: { name: 'Govt School', m: 40 }, bus_stop: { name: 'Town Hall', m: 60 }, liable_days: 12, growth: true });
  assert.equal(suggestedPriority(near.points), 'urgent');
  const said = near.reasons.map((reason) => reason.text).join(' | ');
  assert.match(said, /40 m from a school: Govt School/);
  assert.match(said, /60 m from a bus stop: Town Hall/);
  assert.match(said, /liable for only 12 more days/);
  assert.match(said, /damage has grown/);
  assert.ok(judge({ ...FACTS, support_count: 500, earlier: 90, age_days: 9999, failed_repairs: 50, school: { m: 1, name: 'x' }, hospital: { m: 1, name: 'x' } }).points <= 100);
  assert.equal(judge({ ...FACTS, liable_days: -1 }).points, plain.points); // it has ended: nothing to hurry for
});

test('monthly check of the prediction', () => {
  assert.equal(judgeMonth({ closures: 1000, repeats: 200, top: 100, topRepeats: 45 }), true);
  assert.equal(judgeMonth({ closures: 1000, repeats: 200, top: 100, topRepeats: 22 }), false);
  assert.equal(judgeMonth({ closures: 150, repeats: 50, top: 15, topRepeats: 0 }), null);
});

const visit = (result, second = false, more = {}) => ({ result, second, latitude: 12.9, photo_url: 'x', ...more });
const trialOf = (sites, more = {}) => ({ trial: { working_days: 10 }, sites, days: [], faults: [], sent: 0, ...more });
test('the pass marks of a ward trial', () => {
  const sites = Array.from({ length: 60 }, (_, i) => ({ number: i + 1, second: i < 12, visits: [visit(i % 3 ? 'no_damage' : 'damage'), ...(i < 12 ? [visit(i < 10 === Boolean(i % 3) ? 'no_damage' : 'damage', true)] : [])] }));
  const days = Array.from({ length: 8 }, () => ({ used: true }));
  const good = summarise(trialOf(sites, { days, sent: 1 }));
  const marks = Object.fromEntries(good.marks.map((mark) => [mark.id, mark]));
  assert.deepEqual([marks.days_used.needed, marks.clear_sites.needed, marks.days_lost.needed], [8, 50, 0]);
  assert.deepEqual([marks.second_agrees.reached, marks.second_agrees.needed, marks.second_agrees.of], [10, 10, 12]);
  assert.equal(good.passed, true);

  const without = (change) => summarise(trialOf(sites, { days, sent: 1, ...change }));
  assert.equal(without({ sent: 0 }).passed, false);
  assert.equal(without({ days: days.slice(1) }).passed, false);
  assert.equal(without({ faults: [{ day: '2026-01-05', day_lost: true }] }).passed, false);
  assert.equal(without({ faults: [{ day: '2026-01-05', day_lost: false }] }).passed, true);
  // No position, no photo, or no answer: not clear.
  const vague = sites.map((site, i) => (i < 11 ? { ...site, visits: [visit('damage', false, [{ latitude: null }, { photo_url: null }, { result: 'cannot_tell' }][i % 3])] } : site));
  assert.equal(summarise(trialOf(vague, { days, sent: 1 })).clear, 49);
  assert.equal(summarise(trialOf(sites.map((site) => ({ ...site, visits: [] })))).passed, false);
});

test('the two lists are compared only by the sealed text', () => {
  const sealed = ['CivicFix trial "x", secret 00', '1;A;ranked', '2;B;random', '3;C;ranked', '4;D;random'].join('\n');
  const sites = [1, 2, 3, 4].map((number) => ({ number, visits: [visit(number % 2 ? 'damage' : 'no_damage')] }));
  const { ranked, random, more_per_100: more, by_chance: chance } = compareLists({ sites, sealed });
  assert.deepEqual([ranked, random, more], [{ judged: 2, failed: 2, per_100: 100 }, { judged: 2, failed: 0, per_100: 0 }, 100]);
  assert.equal(chance, 0.1667); // 1 of the 6 ways to share out two failures
  assert.equal(seal('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('chance: Fisher\'s exact test', () => {
  assert.equal(chanceOf(8, 10, 1, 10), 0.0027);
  assert.equal(chanceOf(0, 30, 0, 30), 1);
  assert.ok(chanceOf(15, 30, 14, 30) > 0.4);
});

test('drafts say why a complaint is on the list, in English and in Kannada', () => {
  const record = { ref: '21281234', category: 'pothole', note: 'This complaint comes under BWSSB', check_reason: 'other_agency', agency: 'BWSSB' };
  assert.equal(
    draftCase(record),
    'Complaint 21281234 (pothole) was closed with this note: "This complaint comes under BWSSB". The note says the work belongs to BWSSB. Please send the complaint to them, record their reference number, and keep it open until they confirm the repair with a photo.'
  );
  const kannada = draftCase(record, { lang: 'kn' });
  assert.match(kannada, /21281234/);
  assert.match(kannada, /BWSSB/);
  assert.match(kannada, /[\u0c80-\u0cff]{4,}/);
  for (const reason of ['still_to_do', 'cannot_act', 'no_detail', 'heavy_rain', 'high_risk', 'random']) {
    for (const lang of ['en', 'kn']) {
      const text = draftCase({ ...record, note: null, check_reason: reason }, { lang, rain: { day: '2026-10-03', mm: 41.6 } });
      assert.ok(text.length > 60 && !/undefined|null/.test(text), `${reason} ${lang}: ${text}`);
    }
  }
  assert.match(draftCase({ ...record, check_reason: 'heavy_rain' }, { rain: { day: '2026-10-03', mm: 41.6 } }), /42 mm on 3 October 2026/);
});

test('the letter in Kannada has the same facts', () => {
  const issue = { id: 'abc', title: 'Hole', category: 'pothole', address: 'MG Road', latitude: 12.97, longitude: 77.59, created_at: '2026-01-05T06:00:00Z', responsible_type: 'contractor', responsible_name: 'Example Constructions', liable_until: '2027-03-31' };
  const failed = { checked_at: '2026-06-01T06:00:00Z', repaired_at: '2026-05-02T06:00:00Z', note: 'Open again' };
  const notice = draftNotice(issue, { failed, today: '2026-06-02', lang: 'kn' });
  assert.equal(notice.kind, 'contractor');
  for (const fact of ['Example Constructions', 'MG Road', 'Open again', '2027', '30', 'abc']) assert.ok(notice.body.includes(fact), fact);
  assert.ok(!/undefined|null|NaN/.test(notice.body + notice.subject));
  assert.match(notice.subject, /^ದುರಸ್ತಿ ವಿಫಲವಾಗಿದೆ: ರಸ್ತೆ ಗುಂಡಿ, MG Road$/);
});

test('how long the wards of today are in use', () => {
  const rows = (names, blocks) => blocks.flatMap((block) => names.map((ward) => ({ ward, block, n: '10' })));
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  assert.equal(sameWardsFor(rows(['a', 'b', 'c'], all)), 365);
  assert.equal(sameWardsFor([...rows(['a', 'b', 'c'], [0, 1, 2]), ...rows(['x', 'y'], all.slice(3))]), 90);
  assert.equal(sameWardsFor([...rows(['a'], [0]), ...rows(['b'], all.slice(1))]), 30);
  // Too few complaints to tell a new ward from a quiet one.
  assert.equal(sameWardsFor(all.map((block) => ({ ward: `w${block}`, block, n: '3' }))), 365);
});
