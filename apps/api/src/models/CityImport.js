const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// One file from the city: complaints, contractor works, residents' answers from
// the helpline, places or rain.
const IMPORT_KINDS = ['complaints', 'works', 'answers', 'places', 'rain'];

const CityImport = sequelize.define(
  'CityImport',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    kind: { type: DataTypes.STRING(12), allowNull: false, validate: { isIn: [IMPORT_KINDS] } },
    filename: { type: DataTypes.STRING(200), allowNull: false },
    // waiting, running, done or failed
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'waiting' },
    error: { type: DataTypes.TEXT, allowNull: true },
    rows_read: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    added: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    updated: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    unchanged: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // Rows that have nothing to do with CivicFix, such as property papers.
    skipped: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    refused: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // { "reason": number of rows }, and the first rows in full.
    refused_reasons: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    refused_rows: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    columns_used: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    columns_ignored: { type: DataTypes.ARRAY(DataTypes.STRING), allowNull: false, defaultValue: [] },
    created_by: { type: DataTypes.UUID, allowNull: true },
    finished_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'city_imports',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    underscored: true,
    indexes: [{ fields: ['created_at'] }],
  }
);

module.exports = { CityImport, IMPORT_KINDS };
