#!/usr/bin/env node
// Writes all records in open formats into an empty folder: tables as CSV,
// photos as JPEG, rules as text. For the city, at the end or on request.
//
//   npm run hand-over-data -- /path/to/an/empty/folder
//
// On a server with Docker use deploy/hand-over-data.sh, which also packs it.
require('dotenv').config();

const { writeOpenCopy } = require('../src/services/openCopy');
const { sequelize } = require('../src/config/db');

const main = async () => {
  const dir = process.argv[2];
  if (!dir) throw new Error('Name an empty folder: npm run hand-over-data -- /path/to/folder');
  const { missing } = await writeOpenCopy({ dir, log: console.log });
  if (missing.length) console.warn(`${missing.length} photos are named in the tables but were not found. README.txt lists them.`);
  console.log(`Done: ${dir}`);
};

main()
  .catch((error) => {
    console.error('Could not write the copy:', error.message);
    process.exitCode = 1;
  })
  .finally(() => sequelize.close());
