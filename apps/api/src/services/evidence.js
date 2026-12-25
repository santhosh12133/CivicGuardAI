const { getDistance } = require('geolib');
const { exiftool } = require('../utils/exiftool');
const { getCaptureDate, checkPhotoAge } = require('../utils/photoDate');
const { getPhotoPosition } = require('../utils/photoLocation');

// Photo evidence rules for new reports. See docs/architecture/evidence-validation.md.

const MAX_DISTANCE_M = 200;

// Why a report needs a person to look at it (issues.review_reasons).
const REVIEW_REASONS = {
  NO_PHOTO: 'no_photo',
  REMOTE_PHOTO: 'remote_photo',
  TIME_ZONE_MISSING: 'time_zone_missing',
  SIMILAR_PHOTO: 'similar_photo',
  DUPLICATE_CHECK_FAILED: 'duplicate_check_failed',
  FLAGGED_BY_STAFF: 'flagged_by_staff',
};

// Where a report's position comes from (evidence.location).
const LOCATION = {
  PHOTO: 'photo', // the photo's own GPS agrees with the reported position
  DEVICE: 'device', // the photo has no GPS: only the phone's word for it
};

const reject = (message) => ({ ok: false, message });

const formatDistance = (metres) => (metres < 1000 ? `${metres}m` : `${(metres / 1000).toFixed(1)}km`);

/** What a photo's metadata says about when and where it was taken. */
const describeEvidence = (exif, reported) => {
  const capture = getCaptureDate(exif);
  const position = getPhotoPosition(exif);
  const iso = capture && capture.date.toISOString();
  return {
    // Without a zone this is the wall-clock time the camera wrote, so no "Z".
    captured_at: capture && (capture.zoneKnown ? iso : iso.replace(/Z$/, '')),
    captured_at_zone_known: Boolean(capture && capture.zoneKnown),
    location: position ? LOCATION.PHOTO : LOCATION.DEVICE,
    distance_m: position ? getDistance(position, reported) : null,
  };
};

/**
 * Checks an uploaded photo against the position the phone reported.
 *
 * @returns {Promise<{ ok: false, message: string } |
 *   { ok: true, reasons: string[], evidence: object }>}
 *   `message` is shown to the citizen. `evidence` is what staff see, and is
 *   all that remains of the photo's metadata once it has been stripped.
 */
const checkPhoto = async (filePath, { latitude, longitude }) => {
  let exif;
  try {
    exif = await exiftool.read(filePath);
  } catch (error) {
    console.warn('Could not read photo metadata:', error.message);
    return reject('Unable to read photo metadata. Please capture a new photo with your device camera.');
  }

  const hasGpsTags = Object.keys(exif).some((key) => key.startsWith('GPS'));
  if (!exif.Make && !exif.Model && !exif.DateTimeOriginal && !hasGpsTags) {
    return reject(
      'Photo has no camera metadata. Please capture a new photo directly with your device camera or select from your device photo which has accurate location information.'
    );
  }

  // Only dates embedded in the photo count. Filesystem dates such as
  // FileModifyDate are the time the server saved the upload, so they would
  // make every photo look fresh. See utils/photoDate.js.
  const capture = getCaptureDate(exif);
  if (!capture) {
    return reject('Photo has no date metadata. Please capture a new photo or select one with date information.');
  }
  const age = checkPhotoAge(capture);
  if (!age.ok) {
    return reject(
      age.reason === 'future'
        ? "Photo's capture date is in the future. Please check your device's date and time, then capture a new photo."
        : 'Photo is older than 24 hours. Please capture a fresh photo or select a recent one.'
    );
  }

  const evidence = describeEvidence(exif, { latitude, longitude });
  if (evidence.distance_m !== null && evidence.distance_m > MAX_DISTANCE_M) {
    return reject(
      `Photo was taken ${formatDistance(evidence.distance_m)} away from reported location. ` +
        'Please use a photo taken at the exact location of the issue.'
    );
  }

  // Without a time zone the exact age can't be confirmed; let staff check it.
  return { ok: true, reasons: age.uncertain ? [REVIEW_REASONS.TIME_ZONE_MISSING] : [], evidence };
};

module.exports = { MAX_DISTANCE_M, REVIEW_REASONS, LOCATION, checkPhoto, describeEvidence };
