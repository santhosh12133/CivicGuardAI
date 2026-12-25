const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');

const { UPLOADS_DIR: uploadsDir, deletePhotos } = require('../utils/photoStore');

if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const extensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsDir),
  filename: (_req, file, cb) => {
    const extension = extensions[file.mimetype];
    const filename = `issue-${Date.now()}-${crypto.randomBytes(12).toString('hex')}${extension || '.bin'}`;
    cb(null, filename);
  },
});

const fileFilter = (_req, file, cb) => {
  if (!extensions[file.mimetype]) {
    const error = new Error('Only JPEG, PNG, GIF, and WebP images are allowed');
    error.statusCode = 400;
    return cb(error);
  }
  return cb(null, true);
};

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 20 },
  fileFilter,
});

// Multer reports client mistakes (oversized file, extra files, wrong field
// name) as MulterError without an HTTP status, which the error handler would
// otherwise turn into a 500. Give them proper 4xx statuses here.
const toClientError = (error) => {
  if (!(error instanceof multer.MulterError)) return error;
  const clientError = new Error(
    error.code === 'LIMIT_FILE_SIZE' ? 'Image must be 10 MB or smaller' : error.message
  );
  clientError.statusCode = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  return clientError;
};

/**
 * Wraps a controller that takes an uploaded photo. Multer writes the file
 * before anything has been checked, so whatever happens it is removed once the
 * controller is done. If the controller stored a photo (req.storedPhoto) but
 * never confirmed that something refers to it (req.photoInUse), the stored
 * photo goes too: rejected photos are not kept or served.
 */
const withUpload = (controller) => async (req, res, next) => {
  try {
    await controller(req, res, next);
  } finally {
    const cleanUp = [];
    if (req.file?.path) cleanUp.push(fs.promises.rm(req.file.path, { force: true }));
    if (req.storedPhoto && !req.photoInUse) cleanUp.push(deletePhotos(req.storedPhoto));
    await Promise.all(cleanUp).catch((error) => {
      console.warn('Could not remove an upload:', error.code || error.message);
    });
  }
};

module.exports = {
  uploadsDir,
  withUpload,
  single: (fieldName) => {
    const handler = upload.single(fieldName);
    return (req, res, next) =>
      handler(req, res, (error) => {
        if (error) return next(toClientError(error));
        return next();
      });
  },
};
