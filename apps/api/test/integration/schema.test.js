const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { sequelize } = require('../../src/models');
const { syncSchema } = require('../../src/config/schema');

// A database created by an earlier version (no categories, reporters or
// timeline) must be upgraded in place on start-up without losing data.

before(async () => {
  await sequelize.getQueryInterface().dropAllTables();
  await sequelize.query('DROP TYPE IF EXISTS "enum_issues_status" CASCADE');
  await sequelize.query('DROP TYPE IF EXISTS "enum_users_role" CASCADE');
  await sequelize.query(`
    CREATE TYPE "enum_issues_status" AS ENUM ('Open', 'In Progress', 'Resolved');
    CREATE TABLE issues (
      id UUID PRIMARY KEY,
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      photo_url VARCHAR(255),
      resolved_photo_url VARCHAR(255),
      latitude DECIMAL(9,6) NOT NULL,
      longitude DECIMAL(9,6) NOT NULL,
      address TEXT,
      phash VARCHAR(255),
      needs_review BOOLEAN NOT NULL DEFAULT false,
      status "enum_issues_status" NOT NULL DEFAULT 'Open',
      created_at TIMESTAMPTZ NOT NULL
    );
    INSERT INTO issues (id, title, description, latitude, longitude, needs_review, created_at)
    VALUES ('11111111-1111-4111-8111-111111111111', 'Old report', 'From before categories', 12.9, 77.5, true, NOW());
  `);
});

after(async () => {
  await sequelize.close();
});

test('syncSchema adds the new columns and tables to an older database', async () => {
  const added = await syncSchema();
  assert.ok(added.includes('issues.category'), `added: ${added}`);
  assert.ok(added.includes('issues.user_id'), `added: ${added}`);

  const qi = sequelize.getQueryInterface();
  const issues = await qi.describeTable('issues');
  assert.ok(issues.category);
  assert.ok(issues.user_id);
  const tables = (await qi.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName));
  for (const table of ['users', 'issue_updates', 'photos']) {
    assert.ok(tables.includes(table), `${table} created`);
  }

  const [rows] = await sequelize.query('SELECT title, category, user_id FROM issues');
  assert.deepEqual(rows, [{ title: 'Old report', category: 'other', user_id: null }]);
});

test('a later version can add an index on a column that the table still lacks', async () => {
  await sequelize.query('DROP TABLE handovers');
  await sequelize.query('ALTER TABLE city_records DROP COLUMN handed_over, DROP COLUMN visited_at'); // takes their index along
  const indexes = async () => (await sequelize.query("SELECT indexname FROM pg_indexes WHERE tablename = 'city_records'"))[0].map((row) => row.indexname);
  assert.ok(!(await indexes()).includes('city_records_waiting'));
  assert.deepEqual((await syncSchema()).sort(), ['city_records.handed_over', 'city_records.visited_at']);
  assert.ok((await indexes()).includes('city_records_waiting'));
  assert.deepEqual(await syncSchema(), []);
});

test('issues resolved or reopened by a version without resolved_at are put right at the next start', async () => {
  const insert = (id, status, resolvedAt) =>
    sequelize.query(
      `INSERT INTO issues (id, title, description, latitude, longitude, status, resolved_at, created_at)
       VALUES (:id, 'x', 'x', 12.9, 77.5, :status, :resolvedAt, '2026-01-01')`,
      { replacements: { id, status, resolvedAt } }
    );
  const id = (n) => `22222222-2222-4222-8222-22222222222${n}`;
  await insert(id(1), 'Resolved', null); // resolved twice, says the timeline
  await insert(id(2), 'Resolved', null); // no timeline
  await insert(id(3), 'Open', '2026-03-03'); // reopened
  await insert(id(4), 'Resolved', '2026-04-04'); // already right
  for (const at of ['2026-02-02', '2026-02-20']) {
    await sequelize.query(`INSERT INTO issue_updates (id, issue_id, to_status, created_at) VALUES (gen_random_uuid(), :issue, 'Resolved', :at)`, {
      replacements: { issue: id(1), at },
    });
  }
  for (const issue of [id(3), id(4)]) {
    await sequelize.query(`INSERT INTO repair_checks (id, issue_id, kind, due_on, created_at) VALUES (gen_random_uuid(), :issue, 'day_30', '2026-05-05', now())`, {
      replacements: { issue },
    });
  }
  await syncSchema();
  await syncSchema();
  const [checks] = await sequelize.query('SELECT issue_id FROM repair_checks');
  assert.deepEqual(checks, [{ issue_id: id(4) }], 'no visit to something that is not repaired');
  const [rows] = await sequelize.query(
    `SELECT to_char(resolved_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day FROM issues WHERE id::text LIKE '2222%' ORDER BY id`
  );
  assert.deepEqual(rows.map((row) => row.day), ['2026-02-20', '2026-01-01', null, '2026-04-04']);
  await sequelize.query(`DELETE FROM issue_updates; DELETE FROM issues WHERE id::text LIKE '2222%'`);
});

test('a report flagged before reasons were recorded stays in the review queue', async () => {
  const [rows] = await sequelize.query('SELECT needs_review, review_reasons, evidence, reviewed_by, reviewed_at FROM issues');
  assert.deepEqual(rows, [{ needs_review: true, review_reasons: [], evidence: null, reviewed_by: null, reviewed_at: null }]);
});

test('timelines are looked up through an index', async () => {
  const indexes = await sequelize.getQueryInterface().showIndex('issue_updates');
  assert.ok(indexes.some((index) => index.fields.length === 1 && index.fields[0].attribute === 'issue_id'));
});

test('syncSchema is a no-op on an up-to-date database', async () => {
  assert.deepEqual(await syncSchema(), []);
});
