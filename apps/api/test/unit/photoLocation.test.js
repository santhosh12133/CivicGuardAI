const test = require('node:test');
const assert = require('node:assert/strict');
const { getPhotoPosition } = require('../../src/utils/photoLocation');

const exif = (GPSLatitude, GPSLatitudeRef, GPSLongitude, GPSLongitudeRef) => ({
  GPSLatitude, GPSLatitudeRef, GPSLongitude, GPSLongitudeRef,
});

for (const [label, tags, expected] of [
  ['unsigned values with references', exif(33.8688, 'S', 151.2093, 'E'), { latitude: -33.8688, longitude: 151.2093 }],
  ['already signed values with references', exif(-33.8688, 'S', -58.3816, 'W'), { latitude: -33.8688, longitude: -58.3816 }],
  ['signed values without references', exif(-34.6, undefined, 77.6, undefined), { latitude: -34.6, longitude: 77.6 }],
  ['references written out in full', exif(12.97, 'North', 74.006, 'West'), { latitude: 12.97, longitude: -74.006 }],
  ['numbers stored as text', exif('12.97', 'N', '77.6', 'E'), { latitude: 12.97, longitude: 77.6 }],
  ['a position on the equator', exif(0, 'N', 77.6, 'E'), { latitude: 0, longitude: 77.6 }],
]) {
  test(`reads ${label}`, () => assert.deepEqual(getPhotoPosition(tags), expected));
}

for (const [label, tags] of [
  ['no tags', {}],
  ['no metadata at all', undefined],
  ['only one coordinate', exif(12.97, 'N', undefined, undefined)],
  ['0,0, written when the phone withholds the location', exif(0, 'N', 0, 'E')],
  ['values that are not numbers', exif('undef', 'N', 'undef', 'E')],
  ['impossible values', exif(123, 'N', 77.6, 'E')],
  ['other GPS tags only', { GPSVersionID: '2.3.0.0', GPSDateStamp: '2026:12:25' }],
]) {
  test(`has no position with ${label}`, () => assert.equal(getPhotoPosition(tags), null));
}
