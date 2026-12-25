const fs = require('fs/promises');
const path = require('path');
const { Photo } = require('../models');
const { makeThumbnail } = require('../services/photoProcessing');

// Where multer writes incoming files until they are processed. Photos live in
// the photos table; only ones from before that are still read from here.
const UPLOADS_DIR = path.join(__dirname, '../../uploads');

// Names the upload middleware generates. Anything else is never stored or served.
const UPLOAD_NAME = /^issue-\d+-[0-9a-f]{24}\.(jpg|png|gif|webp|bin)$/;

const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

/** Returns the upload filename referenced by a photo URL, or null. */
const photoNameFromUrl = (url) => {
  if (!url) return null;
  let pathname = String(url);
  try {
    pathname = new URL(pathname).pathname;
  } catch {
    // Relative or malformed: fall back to the raw string.
  }
  const name = path.basename(pathname);
  return UPLOAD_NAME.test(name) ? name : null;
};

/** Stores a processed photo (see services/photoProcessing.js) as a JPEG. */
const savePhoto = async ({ name, data, thumb, hiddenAt = null }) => {
  await Photo.upsert({ name, mime_type: 'image/jpeg', size: data.length, data, thumb, hidden_at: hiddenAt });
  return name;
};

/** The stored name for an upload: processed photos are always JPEGs. */
const storedName = (filename) => `${path.parse(filename).name}.jpg`;

/**
 * Deletes stored photos (database row and local cached file) by URL or name.
 * Unknown names are ignored.
 */
const deletePhotos = async (...urlsOrNames) => {
  const names = [...new Set(urlsOrNames.map(photoNameFromUrl).filter(Boolean))];
  if (!names.length) return 0;
  await Promise.all(names.map((name) => fs.rm(path.join(UPLOADS_DIR, name), { force: true })));
  return Photo.destroy({ where: { name: names } });
};

/** Loads a stored photo as { mime_type, data }, or null. */
const findPhoto = async (name) => {
  if (!UPLOAD_NAME.test(name)) return null;
  return Photo.findByPk(name, { attributes: ['mime_type', 'data'] });
};

/** Loads the small copy of a stored photo, making it if it's missing. */
const findThumbnail = async (name) => {
  if (!UPLOAD_NAME.test(name)) return null;
  const stored = await Photo.findByPk(name, { attributes: ['thumb'] });
  if (!stored) return null;
  if (stored.thumb) return { mime_type: 'image/jpeg', data: stored.thumb };
  const original = await findPhoto(name);
  if (!original) return null;
  try {
    const thumb = await makeThumbnail(original.data);
    await Photo.update({ thumb }, { where: { name } });
    return { mime_type: 'image/jpeg', data: thumb };
  } catch (error) {
    // An older photo that can't be decoded: the browser may still manage.
    console.warn('Could not make a thumbnail:', name, error.message);
    return original;
  }
};

module.exports = {
  UPLOADS_DIR,
  UPLOAD_NAME,
  photoNameFromUrl,
  savePhoto,
  deletePhotos,
  findPhoto,
  findThumbnail,
  storedName,
};
