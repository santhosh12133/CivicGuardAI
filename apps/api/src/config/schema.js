const { sequelize } = require('./db');
// Loads every model and association.
require('../models');

// Columns that were NOT NULL in earlier versions.
const RELAXED_COLUMNS = [
  ['users', 'email'],
  ['users', 'password'],
];

// Indexes on columns that an older database may still lack, so they are created
// after the columns rather than by sync(). "IF NOT EXISTS" keeps this repeatable.
const INDEXES = [
  'CREATE INDEX IF NOT EXISTS issues_created_at ON issues (created_at DESC)',
  'CREATE INDEX IF NOT EXISTS issues_status_created_at ON issues (status, created_at DESC)',
  'CREATE INDEX IF NOT EXISTS issues_user_id ON issues (user_id)',
  'CREATE INDEX IF NOT EXISTS issues_assigned_to ON issues (assigned_to) WHERE assigned_to IS NOT NULL',
  'CREATE INDEX IF NOT EXISTS issues_location ON issues (latitude, longitude)',
  // One report per client_ref: a phone that retries after a lost reply gets the first one back.
  'CREATE UNIQUE INDEX IF NOT EXISTS issues_user_client_ref ON issues (user_id, client_ref) WHERE client_ref IS NOT NULL',
];

// Issues that a version without resolved_at and repair checks resolved or reopened.
// Changes nothing on later starts.
const DATA_FIXES = [
  `UPDATE issues SET resolved_at = COALESCE(
      (SELECT MAX(created_at) FROM issue_updates u WHERE u.issue_id = issues.id AND u.to_status = 'Resolved'), created_at)
    WHERE status = 'Resolved' AND resolved_at IS NULL`,
  `UPDATE issues SET resolved_at = NULL WHERE status <> 'Resolved' AND resolved_at IS NOT NULL`,
  `DELETE FROM repair_checks WHERE result IS NULL AND issue_id IN (SELECT id FROM issues WHERE status <> 'Resolved')`,
];

// Any number; every instance must use the same one.
const SCHEMA_LOCK = 719_204_511;

/** updateSchema(), on one instance at a time when several start together. */
const syncSchema = () =>
  sequelize.transaction(async (transaction) => {
    // Held until this transaction ends. The changes run on other connections.
    await sequelize.query('SELECT pg_advisory_xact_lock(:lock)', { replacements: { lock: SCHEMA_LOCK }, transaction });
    return updateSchema();
  });

/**
 * Creates missing tables and adds missing columns.
 *
 * sequelize.sync() creates tables that don't exist but never changes existing
 * ones, so a database created by an older version would lack new columns
 * (for example issues.category). This adds them, using each attribute's
 * default for existing rows. It never removes or alters columns.
 *
 * @returns {Promise<string[]>} the "table.column" names that were added
 */
const updateSchema = async () => {
  const queryInterface = sequelize.getQueryInterface();
  // New tables first, because a new column can point to one; then the columns;
  // and only then the indexes of tables that were there, which may need both.
  const there = new Set((await queryInterface.showAllTables()).map((table) => (typeof table === 'string' ? table : table.tableName)));
  const models = sequelize.modelManager.getModelsTopoSortedByForeignKey()?.reverse() || Object.values(sequelize.models);
  for (const model of models) if (!there.has(model.getTableName())) await model.sync();

  const added = [];
  for (const model of Object.values(sequelize.models)) {
    const table = model.getTableName();
    const existing = await queryInterface.describeTable(table);
    for (const attribute of Object.values(model.rawAttributes)) {
      const column = attribute.field || attribute.fieldName;
      if (existing[column] || attribute.primaryKey) continue;
      const { type, allowNull, defaultValue, references, onDelete, onUpdate, unique } = attribute;
      await queryInterface.addColumn(table, column, {
        type,
        unique: Boolean(unique),
        allowNull: allowNull !== false || defaultValue === undefined ? true : allowNull,
        defaultValue,
        references,
        onDelete,
        onUpdate,
      });
      added.push(`${typeof table === 'string' ? table : table.tableName}.${column}`);
    }
  }
  await sequelize.sync();
  // Columns that became optional in later versions (Google- and phone-only
  // accounts have no password; phone-only accounts have no email).
  for (const [table, column] of RELAXED_COLUMNS) {
    const columns = await queryInterface.describeTable(table);
    if (columns[column] && columns[column].allowNull === false) {
      await sequelize.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" DROP NOT NULL`);
      added.push(`${table}.${column} (now optional)`);
    }
  }

  for (const statement of [...INDEXES, ...DATA_FIXES]) await sequelize.query(statement);

  if (added.length) console.log('Updated database schema:', added.join(', '));
  return added;
};

module.exports = { syncSchema };
