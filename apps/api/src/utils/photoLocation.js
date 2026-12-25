// Position embedded in a photo.

const onAxis = (value, ref, negativeRef) => {
  // ExifTool may return the value signed, unsigned, or signed with a matching
  // N/S/E/W reference. Use the magnitude with the reference when there is one,
  // so a southern or western position is never negated twice.
  const letter = typeof ref === 'string' ? ref.trim().charAt(0).toUpperCase() : '';
  if (!letter) return value;
  return letter === negativeRef ? -Math.abs(value) : Math.abs(value);
};

const toNumber = (value) => (value === undefined || value === null || value === '' ? NaN : Number(value));

/**
 * Returns { latitude, longitude }, or null when the photo has no usable
 * position. Phones that withhold the location, or had no GPS fix, may write
 * 0,0 or only some of the GPS tags; both count as "no position".
 */
const getPhotoPosition = (exif) => {
  const latitude = onAxis(toNumber(exif?.GPSLatitude), exif?.GPSLatitudeRef, 'S');
  const longitude = onAxis(toNumber(exif?.GPSLongitude), exif?.GPSLongitudeRef, 'W');
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
};

module.exports = { getPhotoPosition };
