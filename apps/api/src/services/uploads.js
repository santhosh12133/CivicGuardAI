const { processPhoto } = require('./photoProcessing');
const { savePhoto, storedName } = require('../utils/photoStore');

// Public URL of a stored photo. API_HOST / API_PROTOCOL are for servers
// reached through a tunnel or proxy that hides the public address.
const photoUrlFor = (req, name) => {
  const host = process.env.API_HOST || req.get('host');
  const protocol = process.env.API_PROTOCOL || req.protocol || 'http';
  return `${protocol}://${host}/uploads/${name}`;
};

const PHOTO_NOT_PROCESSED = 'This photo could not be processed. Please take a new one and try again.';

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
  await savePhoto({ name: req.storedPhoto, data: processed.data, thumb: processed.thumb });
  return { url: photoUrlFor(req, req.storedPhoto), phash: processed.phash };
};

module.exports = { PHOTO_NOT_PROCESSED, storeUpload };
