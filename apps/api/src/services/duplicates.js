const { Op, QueryTypes } = require('sequelize');
const { getDistance } = require('geolib');
const { sequelize, Issue } = require('../models');
const { calculateSimilarity } = require('../utils/phash');

// At least 90 % of the 64 hash bits agree.
const MAX_DIFFERENT_BITS = 6;
// Two unresolved reports of the same category this close are probably one problem.
const NEARBY_M = 50;
const METRES_PER_DEGREE = 111_320;
const MAX_RESULTS = 10;

const HASH = /^[0-9a-f]{16}$/;
// Hamming distance computed by PostgreSQL (14+), so hashes are not loaded into
// Node. The CASE keeps malformed hashes away from the cast.
const DIFFERENT_BITS = `(CASE WHEN phash ~ '^[0-9a-f]{16}$'
  THEN bit_count(CAST('x' || phash AS bit(64)) # CAST('x' || :phash AS bit(64))) END)`;

// A box around a point: a quick first cut that can use an index, before the
// exact distance is worked out. Coordinates are stored with 6 decimals, so it
// is widened by one step for rounding.
const boxAround = ({ latitude, longitude }, metres) => {
  const latSpan = metres / METRES_PER_DEGREE + 1e-6;
  const lonSpan = metres / (METRES_PER_DEGREE * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01)) + 1e-6;
  return {
    south: latitude - latSpan,
    north: latitude + latSpan,
    west: longitude - lonSpan,
    east: longitude + lonSpan,
  };
};

/** Whether any stored photo looks like this one. */
const hasSimilarPhoto = async (phash) => {
  if (!HASH.test(phash || '')) return false;
  const rows = await sequelize.query(
    `SELECT 1 FROM issues WHERE ${DIFFERENT_BITS} <= :maxBits LIMIT 1`,
    { type: QueryTypes.SELECT, replacements: { phash, maxBits: MAX_DIFFERENT_BITS } }
  );
  return rows.length > 0;
};

/**
 * Other reports that may describe the same problem: a very similar photo (any
 * status), or the same category within NEARBY_M metres and not resolved yet.
 * Most similar photo first, then nearest.
 */
const findPossibleDuplicates = async (issue) => {
  const latitude = Number(issue.latitude);
  const longitude = Number(issue.longitude);
  const phash = HASH.test(issue.phash || '') ? issue.phash : null;

  const rows = await sequelize.query(
    `SELECT id, title, status, category, latitude, longitude, phash, photo_url, created_at
       FROM issues
      WHERE id <> :id
        AND ((category = :category AND status <> 'Resolved'
              AND latitude BETWEEN :south AND :north AND longitude BETWEEN :west AND :east)
             ${phash ? `OR ${DIFFERENT_BITS} <= :maxBits` : ''})
      ORDER BY created_at DESC
      LIMIT 100`,
    {
      type: QueryTypes.SELECT,
      replacements: {
        id: issue.id,
        category: issue.category,
        ...boxAround({ latitude, longitude }, NEARBY_M),
        phash,
        maxBits: MAX_DIFFERENT_BITS,
      },
    }
  );

  return rows
    .map((row) => {
      const distance = getDistance(
        { latitude, longitude },
        { latitude: Number(row.latitude), longitude: Number(row.longitude) }
      );
      const similarity = phash && row.phash ? calculateSimilarity(phash, row.phash) : 0;
      const similarPhoto = similarity >= 90;
      const nearby = row.category === issue.category && row.status !== 'Resolved' && distance <= NEARBY_M;
      return {
        id: row.id,
        title: row.title,
        status: row.status,
        photo_url: row.photo_url,
        created_at: row.created_at,
        distance_m: distance,
        similar_photo: similarPhoto,
        nearby,
      };
    })
    .filter((row) => row.similar_photo || row.nearby)
    .sort((a, b) => Number(b.similar_photo) - Number(a.similar_photo) || a.distance_m - b.distance_m)
    .slice(0, MAX_RESULTS);
};

/**
 * Unresolved issues within `radius` metres of a point, nearest first, each with
 * its distance. Shown to a citizen before they send a report.
 */
const findNearby = async ({ latitude, longitude, radius, category, limit = MAX_RESULTS, include = [] }) => {
  const { south, north, west, east } = boxAround({ latitude, longitude }, radius);
  const issues = await Issue.findAll({
    where: {
      status: { [Op.ne]: 'Resolved' },
      latitude: { [Op.between]: [south, north] },
      longitude: { [Op.between]: [west, east] },
      ...(category && { category }),
    },
    include,
    order: [['created_at', 'DESC']],
    limit: 200,
  });
  return issues
    .map((issue) => ({
      issue,
      distance: getDistance(
        { latitude, longitude },
        { latitude: Number(issue.latitude), longitude: Number(issue.longitude) }
      ),
    }))
    .filter(({ distance }) => distance <= radius)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit);
};

module.exports = { NEARBY_M, hasSimilarPhoto, findPossibleDuplicates, findNearby };
