#!/usr/bin/env node
// Fills CivicFix with invented reports, for showing it to people
// (docs/product/demo.md). Run it again on the day, so that the dates are fresh.
//
//   npm run demo-data                # says what is there and what would happen
//   npm run demo-data -- --apply     # adds the reports, or makes them fresh
//   npm run demo-data -- --remove    # takes them out again
//
// Nobody can sign in as the invented people. Real reports are never changed.
// With Docker Compose: docker compose exec civicfix-api node scripts/demo-data.js --apply
require('dotenv').config();

const { sequelize } = require('../src/config/db');
const { syncSchema } = require('../src/config/schema');
const { exiftool } = require('../src/utils/exiftool');
const { addDemo, countReal, isDemo, removeDemo } = require('../src/services/demo');

// More real reports than this is a system in use, where invented ones do harm.
const MAX_REAL = 50;

const baseUrl = () => {
  if (process.env.PUBLIC_API_URL) return process.env.PUBLIC_API_URL;
  if (process.env.API_HOST) return `${process.env.API_PROTOCOL || 'http'}://${process.env.API_HOST}`;
  return `http://localhost:${process.env.PORT || 5000}`;
};

const main = async () => {
  await syncSchema();
  if (process.argv.includes('--remove')) {
    console.log(`Removed ${await removeDemo()} invented reports.`);
    return;
  }
  const real = await countReal();
  console.log(`Real reports: ${real}. Invented reports: ${(await isDemo()) ? 'there already' : 'none'}.`);
  if (real > MAX_REAL) throw new Error('this looks like a system in use. Use a separate server for demonstrations');
  if (!process.argv.includes('--apply')) {
    console.log('Nothing was changed. Add --apply to put invented reports in, or --remove to take them out.');
    return;
  }
  const { reports, residents, staff } = await addDemo({ baseUrl: baseUrl() });
  console.log(`Added ${reports} invented reports by ${residents} residents, handled by ${staff} staff members.`);
  console.log('The portal and the app now say that this is a demonstration. Take them out with --remove.');
};

main()
  .catch((error) => {
    console.error('Not done:', error.message);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([sequelize.close(), exiftool.end()]));
