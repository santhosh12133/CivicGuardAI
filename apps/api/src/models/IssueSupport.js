const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// "I see this too": a citizen backs an existing report instead of filing the
// same problem again. One row per person and issue.
const IssueSupport = sequelize.define(
  'IssueSupport',
  {
    issue_id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false, primaryKey: true },
  },
  {
    tableName: 'issue_supports',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [{ fields: ['user_id'] }],
  }
);

module.exports = { IssueSupport };
