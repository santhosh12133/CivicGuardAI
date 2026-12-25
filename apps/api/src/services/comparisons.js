const { RepairCheck } = require('../models');
const { findPhoto, photoNameFromUrl } = require('../utils/photoStore');
const { refreshUrgency } = require('./urgency');
const helper = require('./helper');

// The photo of the finished repair against the one of a visit: is it the same
// spot, and what has changed? Only a hint for the person who decides.

/** Compares two stored photos by URL. Null when one is missing or the helper is not there. */
const compareStored = async (olderUrl, newerUrl) => {
  const names = [olderUrl, newerUrl].map(photoNameFromUrl);
  if (names.some((name) => !name) || !helper.isSetUp()) return null;
  const [older, newer] = await Promise.all(names.map(findPhoto));
  if (!older || !newer) return null;
  return helper.comparePhotos(older.data, newer.data);
};

let last = Promise.resolve();
/** After a visit was saved: nobody waits for the answer. */
const compareLater = ({ checkId, issueId, olderUrl, newerUrl }) => {
  last = last.then(async () => {
    try {
      const comparison = await compareStored(olderUrl, newerUrl);
      if (!comparison) return;
      await RepairCheck.update({ comparison: { ...comparison, older: olderUrl } }, { where: { id: checkId } });
      await refreshUrgency([issueId]);
    } catch (error) {
      console.warn('Could not compare two photos:', error.message);
    }
  });
  return last;
};
const comparisonsDone = () => last;

module.exports = { compareStored, compareLater, comparisonsDone };
