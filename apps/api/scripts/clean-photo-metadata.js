#!/usr/bin/env node
// Removes GPS, capture time, phone model and other metadata from photos that
// were stored before the API did this on upload. Run it once after upgrading.
//
//   npm run clean-photos             # dry run: count what would change
//   npm run clean-photos -- --apply
//
// Back up the database first: removed metadata can't be brought back. What it
// showed about a report (when, and how far away) is kept for staff.
require('dotenv').config();

const { cleanStoredPhotos } = require('../src/utils/cleanStoredPhotos');
const { syncSchema } = require('../src/config/schema');
const { sequelize } = require('../src/config/db');
const { exiftool } = require('../src/utils/exiftool');

const main = async () => {
  const dryRun = !process.argv.includes('--apply');
  await syncSchema(); // the evidence column may not exist yet
  const { checked, cleaned, recorded, failed } = await cleanStoredPhotos({ dryRun });

  console.log(`Photos checked: ${checked}`);
  console.log(`${dryRun ? 'With metadata' : 'Cleaned'}: ${cleaned.length}`);
  console.log(`Evidence ${dryRun ? 'to record' : 'recorded'} on reports: ${recorded}`);
  for (const line of failed) console.log(`Could not process ${line}`);
  if (dryRun && cleaned.length) console.log('\nDry run only. Re-run with --apply to clean them.');
  if (failed.length) process.exitCode = 1;
};

main()
  .catch((error) => {
    console.error('Cleaning failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([sequelize.close(), exiftool.end()]));
