const { QueryTypes } = require('sequelize');
const { sequelize } = require('../models');
const { deletePhotos, photoNameFromUrl } = require('../utils/photoStore');

// Every place that can point to a stored photo. A new column with a photo
// belongs in this list, or the clean-up takes its photos for rubbish.
const PHOTO_COLUMNS = [
  ['issues', 'photo_url'], ['issues', 'resolved_photo_url'], ['issue_updates', 'photo_url'], ['repair_checks', 'photo_url'],
  ['repair_checks', "comparison->>'older'"], ['handovers', 'photo_url'], ['site_visits', 'photo_url'],
];

/** The names of all photos something points to. */
const photosInUse = async () => {
  const parts = PHOTO_COLUMNS.map(([table, column]) => `SELECT ${column} AS url FROM ${table} WHERE ${column} IS NOT NULL`);
  const rows = await sequelize.query(parts.join(' UNION '), { type: QueryTypes.SELECT });
  return new Set(rows.map((row) => photoNameFromUrl(row.url)).filter(Boolean));
};

/**
 * Deletes photos after what they belonged to is gone, except those something
 * else still shows: the photo of a visit is also the first one of its issue.
 */
const deleteUnusedPhotos = async (urls) => {
  const names = [...new Set(urls.map(photoNameFromUrl).filter(Boolean))];
  if (!names.length) return 0;
  const used = await photosInUse();
  return deletePhotos(...names.filter((name) => !used.has(name)));
};

module.exports = { PHOTO_COLUMNS, photosInUse, deleteUnusedPhotos };
