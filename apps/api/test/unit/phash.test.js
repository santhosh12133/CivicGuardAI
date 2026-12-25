const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
  hammingDistance,
  calculateSimilarity,
} = require('../../src/utils/phash');
const { computePHash } = require('../../src/services/photoProcessing');

const fixture = (name) => path.join(__dirname, '..', 'fixtures', name);

test('hammingDistance counts differing bits', () => {
  assert.equal(hammingDistance('0000', '0000'), 0);
  assert.equal(hammingDistance('000f', '0000'), 4);
  assert.equal(hammingDistance('ffffffffffffffff', '0000000000000000'), 64);
});

test('hammingDistance treats missing or mismatched hashes as maximally different', () => {
  assert.equal(hammingDistance(null, 'abcd'), 64);
  assert.equal(hammingDistance('abcd', ''), 64);
  assert.equal(hammingDistance('abcd', 'abcdef'), 64);
});

test('calculateSimilarity converts distance to a percentage of 64 bits', () => {
  assert.equal(calculateSimilarity('ffffffffffffffff', 'ffffffffffffffff'), 100);
  assert.equal(calculateSimilarity('ffffffffffffffff', '0000000000000000'), 0);
  // 6 differing bits -> (1 - 6/64) * 100 = 90.625 -> 90.6
  assert.equal(calculateSimilarity('ffffffffffffffff', 'ffffffffffffffc0'), 90.6);
});

test('computePHash is deterministic and separates different scenes', async () => {
  const pothole = await computePHash(fixture('pothole.jpg'));
  const again = await computePHash(fixture('pothole.jpg'));
  const streetlight = await computePHash(fixture('streetlight.jpg'));

  assert.match(pothole, /^[0-9a-f]{16}$/);
  assert.equal(pothole, again);
  assert.ok(
    calculateSimilarity(pothole, streetlight) < 90,
    `different scenes scored ${calculateSimilarity(pothole, streetlight)}% similar`
  );
});

test('computePHash rejects a missing file', async () => {
  await assert.rejects(computePHash(fixture('does-not-exist.jpg')));
});
