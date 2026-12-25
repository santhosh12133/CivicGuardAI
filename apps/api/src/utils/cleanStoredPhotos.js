const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { Issue, Photo } = require('../models');
const { exiftool } = require('./exiftool');
const { stripMetadata } = require('./photoMetadata');
const { UPLOADS_DIR, photoNameFromUrl } = require('./photoStore');
const { describeEvidence } = require('../services/evidence');

/**
 * Removes metadata from photos stored before the API did so on upload, in the
 * photos table and in the uploads/ cache. For report photos, what the metadata
 * showed is first recorded in issues.evidence, because it can't be read again.
 * Safe to repeat, and to run while the API is serving. Changes nothing if dryRun.
 *
 * @returns {Promise<{ checked: number, cleaned: string[], recorded: number, failed: string[] }>}
 */
const cleanStoredPhotos = async ({ dryRun = true } = {}) => {
  const issues = await Issue.findAll({ attributes: ['id', 'photo_url', 'latitude', 'longitude', 'evidence'] });
  const issueByPhoto = new Map(issues.map((issue) => [photoNameFromUrl(issue.photo_url), issue]));
  const names = (await Photo.findAll({ attributes: ['name'], order: [['name', 'ASC']], raw: true })).map((row) => row.name);

  const result = { checked: 0, cleaned: [], recorded: 0, failed: [] };
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'civicfix-clean-'));
  try {
    // One at a time: photos can be 10 MB each.
    for (const name of names) {
      const photo = await Photo.findByPk(name);
      if (!photo) continue; // deleted meanwhile
      result.checked += 1;
      const file = path.join(workDir, name);
      try {
        await fs.writeFile(file, photo.data);
        const exif = await exiftool.read(file);
        await stripMetadata(file);
        const data = await fs.readFile(file);
        if (data.equals(photo.data)) continue; // already clean
        result.cleaned.push(name);

        const issue = issueByPhoto.get(name);
        const evidence = issue && !issue.evidence
          ? describeEvidence(exif, { latitude: Number(issue.latitude), longitude: Number(issue.longitude) })
          : null;
        if (evidence) result.recorded += 1;
        if (dryRun) continue;
        if (evidence) await issue.update({ evidence });
        await photo.update({ data, size: data.length });
        await fs.rm(path.join(UPLOADS_DIR, name), { force: true }); // the database copy is served
      } catch (error) {
        result.failed.push(`${name}: ${error.message}`);
      } finally {
        await fs.rm(file, { force: true });
      }
    }
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
  return result;
};

module.exports = { cleanStoredPhotos };
