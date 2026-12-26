const { test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { addDays, dayOf, timeZoneName, today } = require('../../src/utils/day');

afterEach(() => {
  mock.timers.reset();
  delete process.env.TIME_ZONE;
});

test('after midnight in India it is a new day, although it is still yesterday in UTC', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T19:50:00Z') });
  assert.equal(today(), '2026-12-27');
  assert.equal(today('UTC'), '2026-12-26');
});

test('TIME_ZONE sets the day for a city elsewhere', () => {
  process.env.TIME_ZONE = 'America/New_York';
  assert.equal(dayOf('2026-12-27T03:00:00Z'), '2026-12-26');
});

test('a calendar day is never moved to another one', () => {
  for (const zone of ['Asia/Kolkata', 'America/New_York', 'UTC']) {
    process.env.TIME_ZONE = zone;
    assert.equal(dayOf('2026-12-27'), '2026-12-27');
    assert.equal(addDays('2026-12-27', 5), '2027-01-01');
  }
});

test('days are counted from the local day of a moment', () => {
  assert.equal(addDays(new Date('2026-12-26T19:50:00Z'), 30), '2027-01-26');
});

test('the old names that browsers send become the present ones', () => {
  assert.equal(timeZoneName('Asia/Calcutta'), 'Asia/Kolkata');
  assert.equal(timeZoneName('Asia/Kolkata'), 'Asia/Kolkata');
  assert.equal(timeZoneName('UTC'), 'UTC');
  for (const wrong of ['Mars/Olympus', '+05:30', "UTC'; DROP TABLE issues", '']) assert.equal(timeZoneName(wrong), null, wrong);
});
