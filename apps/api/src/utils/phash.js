const { imageHash } = require('image-hash');

/**
 * Compute perceptual hash (pHash) for an image file.
 * Uses a 8x8 grid for 64-bit hash, which is standard for pHash.
 * JPEG, PNG and WebP are supported; other formats reject.
 *
 * Hashes are stored and compared for years: 8 bits per row (64 in all) and the
 * quick algorithm (false) must not change.
 * @param {string} imagePath - Path to the image file
 * @returns {Promise<string>} - Hex string representation of the hash
 */
const computePHash = (imagePath) => imageHash(imagePath, 8, false);

/**
 * Calculate Hamming distance between two hashes.
 * Hamming distance = number of differing bits between two hashes.
 * @param {string} hash1 - Hex string hash 1
 * @param {string} hash2 - Hex string hash 2
 * @returns {number} - Hamming distance (0-64 for 64-bit hashes)
 */
function hammingDistance(hash1, hash2) {
  if (!hash1 || !hash2) {
    return 64; // Maximum distance if either hash is missing
  }

  if (hash1.length !== hash2.length) {
    return 64; // Maximum distance if hashes have different lengths
  }

  let distance = 0;

  // Convert hex strings to binary and count differing bits
  for (let i = 0; i < hash1.length; i++) {
    const bits1 = parseInt(hash1[i], 16).toString(2).padStart(4, '0');
    const bits2 = parseInt(hash2[i], 16).toString(2).padStart(4, '0');

    for (let j = 0; j < bits1.length; j++) {
      if (bits1[j] !== bits2[j]) {
        distance++;
      }
    }
  }

  return distance;
}

/**
 * Calculate similarity percentage between two hashes.
 * Similarity = (1 - hamming_distance / 64) * 100
 * @param {string} hash1 - Hex string hash 1
 * @param {string} hash2 - Hex string hash 2
 * @returns {number} - Similarity percentage (0-100)
 */
function calculateSimilarity(hash1, hash2) {
  const distance = hammingDistance(hash1, hash2);
  const similarity = (1 - distance / 64) * 100;
  return Math.round(similarity * 10) / 10; // Round to 1 decimal place
}

module.exports = {
  computePHash,
  hammingDistance,
  calculateSimilarity,
};
