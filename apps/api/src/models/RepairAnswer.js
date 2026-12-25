const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// "Is it really fixed?" One answer per person about the current repair, from
// the people who reported or support the issue. Cleared when it is reopened.
const RepairAnswer = sequelize.define(
  'RepairAnswer',
  {
    issue_id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
    fixed: { type: DataTypes.BOOLEAN, allowNull: false },
  },
  {
    tableName: 'repair_answers',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    underscored: true,
    indexes: [{ fields: ['user_id'] }],
  }
);

module.exports = { RepairAnswer };
