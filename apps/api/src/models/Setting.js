const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// What staff can change without a new version: the note rules, the limits for rain.
const Setting = sequelize.define(
  'Setting',
  {
    key: { type: DataTypes.STRING(40), primaryKey: true },
    value: { type: DataTypes.JSONB, allowNull: false },
    updated_by: { type: DataTypes.UUID, allowNull: true },
  },
  { tableName: 'settings', timestamps: true, createdAt: false, updatedAt: 'updated_at', underscored: true }
);

module.exports = { Setting };
