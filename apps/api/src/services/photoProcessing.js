const sharp = require('sharp');
const { imageHash } = require('image-hash');

// Uploaded photos are decoded and written again as plain JPEGs before they are
// stored. That fixes three things at once: a 10 MB camera photo becomes a few
// hundred KB, no metadata survives, and whatever else was in the file (it only
// claimed to be an image) is gone. The work runs in libvips' own threads, so
// the API keeps answering other requests meanwhile.

const FULL_PX = 2048; // longest side of the stored photo
const THUMB_PX = 480; // longest side of the copy used in lists
const MAX_PIXELS = 210_000_000; // the largest phone cameras take about 200 MP

sharp.cache(false); // every photo is seen once; keep the memory for requests
sharp.concurrency(1);
// Only the formats the API accepts, whatever the file claims to be.
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({
  operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp', 'VipsForeignLoadNsgif'],
});

// A few photos at a time: each needs tens of megabytes while it is decoded.
const MAX_AT_ONCE = 2;
let running = 0;
const waiting = [];
const limited = async (work) => {
  if (running >= MAX_AT_ONCE) await new Promise((resolve) => { waiting.push(resolve); });
  else running += 1;
  try {
    return await work();
  } finally {
    // Hand the place over directly, so nobody can slip in between.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
};

const open = (input) => sharp(input, { limitInputPixels: MAX_PIXELS, failOn: 'error', sequentialRead: true });

const toJpeg = (input, longestSide, quality) =>
  open(input)
    .autoOrient()
    .resize(longestSide, longestSide, { fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();

const makeThumbnail = (input) => limited(() => toJpeg(input, THUMB_PX, 72));

/**
 * 64-bit perceptual hash, as 16 hex digits.
 *
 * image-hash averages an 8 x 8 grid of blocks. Shrinking the photo first gives
 * the same averages as long as the grid still falls on the same places, hence
 * the multiples of 8. Decoding a phone photo at full size in JavaScript, as
 * before, stopped the whole API for a second or more and failed above ~45 MP.
 */
const HASH_PX = 512;
const computePHash = async (input) => {
  const { width, height } = await open(input).metadata();
  const gridWidth = width - (width % 8);
  const gridHeight = height - (height % 8);
  if (!gridWidth || !gridHeight) throw new Error('The image is too small');
  const scale = Math.min(1, HASH_PX / Math.max(gridWidth, gridHeight));
  const toGrid = (side) => Math.max(8, Math.round((side * scale) / 8) * 8);
  const data = await open(input)
    .extract({ left: 0, top: 0, width: gridWidth, height: gridHeight })
    .resize(toGrid(gridWidth), toGrid(gridHeight), { fit: 'fill' })
    .png({ compressionLevel: 0 })
    .toBuffer();
  // 8 bits per row and the quick algorithm: stored hashes depend on both.
  return imageHash({ data, name: 'photo.png' }, 8, false);
};

/**
 * Prepares an uploaded photo for storing. Rejects if it can't be decoded.
 * `phash` is null for report photos that could not be hashed, and is only
 * computed when asked for.
 *
 * @returns {Promise<{ data: Buffer, thumb: Buffer, phash: string | null }>}
 */
const processPhoto = (filePath, { hash = false } = {}) =>
  limited(async () => {
    const data = await toJpeg(filePath, FULL_PX, 82);
    const thumb = await toJpeg(data, THUMB_PX, 72);
    let phash = null;
    if (hash) {
      try {
        phash = await computePHash(filePath);
      } catch (error) {
        console.warn('Could not compute the photo hash:', error.message);
      }
    }
    return { data, thumb, phash };
  });

module.exports = { FULL_PX, THUMB_PX, processPhoto, makeThumbnail, computePHash };
