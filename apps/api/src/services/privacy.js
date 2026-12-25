const { Op } = require('sequelize');
const { Photo } = require('../models');
const { makeThumbnail } = require('./photoProcessing');
const helper = require('./helper');

/**
 * Hides faces and number plates in photos that were stored while the helper
 * service was away, or before it existed. The newest first: those are looked at
 * most. Stops when the service can't be reached.
 */
const hideInStoredPhotos = async ({ limit = 200 } = {}) => {
  if (!helper.isSetUp()) return { looked: 0, hidden: 0 };
  let looked = 0;
  let hidden = 0;
  const failed = [];
  while (looked + failed.length < limit) {
    const photo = await Photo.findOne({
      where: { hidden_at: null, ...(failed.length && { name: { [Op.notIn]: failed } }) },
      attributes: ['name', 'data'],
      order: [['created_at', 'DESC']],
    });
    if (!photo) break;
    try {
      const result = await helper.hidePrivate(photo.data);
      const change = { hidden_at: new Date() };
      if (result.data) {
        Object.assign(change, { data: result.data, size: result.data.length, mime_type: 'image/jpeg', thumb: await makeThumbnail(result.data) });
        hidden += 1;
      }
      // Only if nobody replaced or deleted it meanwhile.
      await Photo.update(change, { where: { name: photo.name, hidden_at: null } });
      looked += 1;
    } catch (error) {
      if (error.status !== 422) throw error;
      failed.push(photo.name); // not a photo this service can read, such as an old GIF
      await Photo.update({ hidden_at: new Date(0) }, { where: { name: photo.name } });
    }
  }
  return { looked, hidden };
};

module.exports = { hideInStoredPhotos };
