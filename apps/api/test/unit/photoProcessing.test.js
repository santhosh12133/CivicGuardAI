const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { computePHash, processPhoto } = require('../../src/services/photoProcessing');
const { hammingDistance } = require('../../src/utils/phash');

const fixture = path.join(__dirname, '..', 'fixtures', 'pothole.jpg');
const scaled = (width, height, format = 'jpeg') =>
  sharp(fixture).resize(width, height, { fit: 'fill' }).toFormat(format).toBuffer();
const tempFile = (t, data, name = 'photo.jpg') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'civicfix-photo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  fs.writeFileSync(file, data);
  return file;
};

test('hashes still match the ones stored by earlier versions', async () => {
  // Computed by the version that decoded photos at full size, in JavaScript.
  const stored = '522bc70383870396';
  const now = await computePHash(fixture);
  assert.ok(hammingDistance(stored, now) <= 2, `${stored} became ${now}`);
});

test('a phone-sized copy of a photo still matches the original', async () => {
  const original = await computePHash(fixture);
  for (const [width, height] of [[4000, 4000], [4000, 3000], [1203, 1601]]) {
    const distance = hammingDistance(original, await computePHash(await scaled(width, height)));
    assert.ok(distance <= 6, `${width}x${height}: ${distance} bits differ`);
  }
});

test('large photos are reduced, small ones are not enlarged', async (t) => {
  const large = await processPhoto(tempFile(t, await scaled(4000, 3000)), { hash: true });
  const big = await sharp(large.data).metadata();
  assert.deepEqual([big.width, big.height, big.format], [2048, 1536, 'jpeg']);
  assert.match(large.phash, /^[0-9a-f]{16}$/);

  const small = await processPhoto(tempFile(t, await scaled(200, 100)));
  const kept = await sharp(small.data).metadata();
  assert.deepEqual([kept.width, kept.height], [200, 100]);
  assert.equal(small.phash, null, 'only when asked for');
});

for (const format of ['png', 'webp', 'gif']) {
  test(`${format} photos are stored as JPEG and can be compared`, async (t) => {
    const { data, thumb, phash } = await processPhoto(tempFile(t, await scaled(640, 480, format), `photo.${format}`), { hash: true });
    assert.equal((await sharp(data).metadata()).format, 'jpeg');
    assert.equal((await sharp(thumb).metadata()).format, 'jpeg');
    assert.ok(hammingDistance(phash, await computePHash(await scaled(640, 480))) <= 6);
  });
}

test('files that only pretend to be photos are refused', async (t) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
  for (const content of [svg, 'plain text', '%PDF-1.4', '']) {
    await assert.rejects(processPhoto(tempFile(t, content)), content.slice(0, 10));
  }
});

test('many photos at once are all processed, a few at a time', async (t) => {
  const file = tempFile(t, await scaled(1600, 1200));
  const results = await Promise.all(Array.from({ length: 12 }, () => processPhoto(file, { hash: true })));
  assert.equal(new Set(results.map((result) => result.phash)).size, 1);
});

test('one bad photo does not block the ones after it', async (t) => {
  const bad = tempFile(t, 'nope');
  const good = tempFile(t, await scaled(800, 600));
  const results = await Promise.allSettled([bad, bad, bad, good, good, good].map((file) => processPhoto(file)));
  assert.deepEqual(results.map((result) => result.status), [...Array(3).fill('rejected'), ...Array(3).fill('fulfilled')]);
});
