const test = require('node:test');
const assert = require('node:assert/strict');
const https = require('https');
const { EventEmitter } = require('events');
const { reverseGeocode } = require('../../src/utils/geocoding');

// Stands in for OpenStreetMap: answers with `reply()`.
const fakeProvider = (t, reply) => {
  let calls = 0;
  t.mock.method(https, 'get', (url, options, onResponse) => {
    calls += 1;
    const { status, body } = reply();
    const res = new EventEmitter();
    res.statusCode = status;
    setImmediate(() => {
      onResponse(res);
      res.emit('data', JSON.stringify(body));
      res.emit('end');
    });
    return Object.assign(new EventEmitter(), { destroy() {} });
  });
  return () => calls;
};

test('an address is remembered for a day; a failed lookup only for ten minutes', async (t) => {
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  delete process.env.GEOCODING_ENABLED;
  let up = false;
  const calls = fakeProvider(t, () => (up ? { status: 200, body: { address: { road: 'MG Road', city: 'Bengaluru' } } } : { status: 503, body: {} }));

  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const lookUp = () => reverseGeocode(12.9756, 77.6066, 0);

  assert.equal(await lookUp(), 'Location (12.9756, 77.6066)');
  up = true;
  now += 9 * 60 * 1000;
  assert.equal(await lookUp(), 'Location (12.9756, 77.6066)', 'not asked again yet');
  assert.equal(calls(), 1);

  now += 2 * 60 * 1000;
  assert.equal(await lookUp(), 'MG Road, Bengaluru', 'the outage is over');
  now += 23 * 60 * 60 * 1000;
  assert.equal(await lookUp(), 'MG Road, Bengaluru');
  assert.equal(calls(), 2);
  now += 2 * 60 * 60 * 1000;
  await lookUp();
  assert.equal(calls(), 3, 'refreshed after a day');
});
