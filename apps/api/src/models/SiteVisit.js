const { DataTypes, Op } = require('sequelize');
const { sequelize } = require('../config/db');

// A visit to a place from the city's files, in ordinary work or in a ward trial.
const VISIT_RESULTS = ['damage', 'no_damage', 'cannot_tell', 'site_not_found'];

const SiteVisit = sequelize.define(
  'SiteVisit',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    record_id: { type: DataTypes.INTEGER, allowNull: false },
    trial_site_id: { type: DataTypes.INTEGER, allowNull: true },
    // The visit of the second engineer, made without knowing the first answer.
    second: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    result: { type: DataTypes.STRING(16), allowNull: false, validate: { isIn: [VISIT_RESULTS] } },
    photo_url: { type: DataTypes.STRING, allowNull: true },
    photo_no: { type: DataTypes.STRING(40), allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    distance_m: { type: DataTypes.INTEGER, allowNull: true },
    visited_by: { type: DataTypes.UUID, allowNull: true },
    visited_at: { type: DataTypes.DATE, allowNull: false },
    // Made up by the browser for each visit: sending it again after a lost reply changes nothing.
    client_ref: { type: DataTypes.UUID, allowNull: true },
  },
  {
    tableName: 'site_visits',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [
      { fields: ['record_id'] },
      { fields: ['visited_at'] },
      { name: 'site_visits_trial', unique: true, fields: ['trial_site_id', 'second'], where: { trial_site_id: { [Op.ne]: null } } },
      { name: 'site_visits_client_ref', unique: true, fields: ['client_ref'] },
    ],
  }
);

module.exports = { SiteVisit, VISIT_RESULTS };
