const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Something a person should know about an issue: shown under the bell in the
// app and the portal.
const NOTIFICATION_TYPES = ['status', 'update', 'assigned'];

const Notification = sequelize.define(
  'Notification',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    user_id: { type: DataTypes.UUID, allowNull: false },
    issue_id: { type: DataTypes.UUID, allowNull: false },
    type: { type: DataTypes.STRING(20), allowNull: false, validate: { isIn: [NOTIFICATION_TYPES] } },
    title: { type: DataTypes.STRING, allowNull: false },
    body: { type: DataTypes.TEXT, allowNull: true },
    read_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'notifications',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [{ fields: ['user_id', 'created_at'] }, { fields: ['issue_id'] }],
  }
);

module.exports = { Notification };
