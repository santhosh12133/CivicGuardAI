const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const created = { timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true };

// A finished road, light or drain work: who did it and until when they are liable.
const Work = sequelize.define(
  'Work',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    job_code: { type: DataTypes.STRING(60), allowNull: false },
    contractor: { type: DataTypes.STRING(120), allowNull: false },
    category: { type: DataTypes.STRING(30), allowNull: true },
    description: { type: DataTypes.STRING(300), allowNull: true },
    ward: { type: DataTypes.STRING(120), allowNull: true },
    address: { type: DataTypes.STRING(300), allowNull: false, defaultValue: '' },
    latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    completed_on: { type: DataTypes.DATEONLY, allowNull: false },
    liable_until: { type: DataTypes.DATEONLY, allowNull: true },
    import_id: { type: DataTypes.UUID, allowNull: true },
  },
  {
    ...created,
    tableName: 'works',
    indexes: [
      { name: 'works_job', unique: true, fields: ['job_code', 'address'] },
      { fields: ['latitude', 'longitude'] },
    ],
  }
);

// Where damage hurts most people.
const PLACE_KINDS = ['school', 'hospital', 'bus_stop'];
const Place = sequelize.define(
  'Place',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    kind: { type: DataTypes.STRING(12), allowNull: false, validate: { isIn: [PLACE_KINDS] } },
    name: { type: DataTypes.STRING(200), allowNull: false },
    latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: false },
    import_id: { type: DataTypes.UUID, allowNull: true },
  },
  {
    ...created,
    tableName: 'places',
    indexes: [
      { name: 'places_once', unique: true, fields: ['kind', 'name', 'latitude', 'longitude'] },
      { fields: ['latitude', 'longitude'] },
    ],
  }
);

const RainDay = sequelize.define(
  'RainDay',
  {
    day: { type: DataTypes.DATEONLY, primaryKey: true },
    mm: { type: DataTypes.REAL, allowNull: false },
    source: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'staff' }, // staff, file or automatic
    // When visits were planned because of it. Null: not heavy enough, or not yet.
    planned_at: { type: DataTypes.DATE, allowNull: true },
  },
  { ...created, tableName: 'rain_days' }
);

module.exports = { Work, Place, PLACE_KINDS, RainDay };
