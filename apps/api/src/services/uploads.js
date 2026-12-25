const { processPhoto, makeThumbnail } = require('./photoProcessing');
const helper = require('./helper');
const { savePhoto, storedName } = require('../utils/photoStore');

// Public URL of a stored photo. API_HOST / API_PROTOCOL are for servers
// reached through a tunnel or proxy that hides the public address.
const photoUrlFor = (req, name) => {
  const host = process.env.API_HOST || req.get('host');
  const protocol = process.env.API_PROTOCOL || req.protocol || 'http';
  return `${protocol}://${host}/uploads/${name}`;
};

const PHOTO_NOT_PROCESSED = 'This photo could not be processed. Please take a new one and try again.';

/**
 * Hides faces and number plates in a processed photo. Returns the photo to
 * store and when it was looked at: null when the helper service could not, so
 * that maintenance does it later (services/privacy.js).
 */
const hideIn = async ({ data, thumb }) => {
  if (!helper.isSetUp()) return { data, thumb, hiddenAt: null };
  try {
    const hidden = await helper.hidePrivate(data);
    if (!hidden.data) return { data, thumb, hiddenAt: new Date() };
    return { data: hidden.data, thumb: await makeThumbnail(hidden.data), hiddenAt: new Date() };
  } catch (error) {
    console.warn('Could not hide faces and number plates yet:', error.message);
    return { data, thumb, hiddenAt: null };
  }
};

// Re-encodes the uploaded photo and stores it. Photos are public, so the
// original, with its metadata, is never kept. Returns null if the file can't be
// decoded. withUpload() removes the stored photo again unless the controller
// sets req.photoInUse.
const storeUpload = async (req, options) => {
  let processed;
  try {
    processed = await processPhoto(req.file.path, options);
  } catch (error) {
    console.warn('Could not process an uploaded photo:', error.message);
    return null;
  }
  req.storedPhoto = storedName(req.file.filename);
  const { data, thumb, hiddenAt } = await hideIn(processed);
  await savePhoto({ name: req.storedPhoto, data, thumb, hiddenAt });
  return { url: photoUrlFor(req, req.storedPhoto), phash: processed.phash };
};

module.exports = { PHOTO_NOT_PROCESSED, hideIn, storeUpload };
