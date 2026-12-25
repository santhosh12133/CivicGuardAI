const { exiftool } = require('./exiftool');

// Kept: how to turn the picture the right way up, and its colour profile.
const STRIP_ARGS = ['-all=', '-tagsFromFile', '@', '-Orientation', '-ICC_Profile', '-overwrite_original'];

/**
 * Removes embedded metadata (GPS, capture time, phone model, serial numbers,
 * owner name, thumbnails, motion-photo clips) from an image file, in place.
 * Photos are public, so this runs after the evidence checks and before the
 * photo is stored. The pixels are not re-encoded.
 */
const stripMetadata = (filePath) => exiftool.write(filePath, {}, { writeArgs: STRIP_ARGS });

module.exports = { stripMetadata };
