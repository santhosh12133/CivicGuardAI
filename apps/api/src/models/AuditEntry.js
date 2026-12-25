const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Who did what in the portal. Written by services/audit.js; the API has no way
// to change or delete an entry.
const AuditEntry = sequelize.define(
  'AuditEntry',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    // Null if that account was removed later; actor_name still says who it was.
    actor_id: { type: DataTypes.UUID, allowNull: true },
    actor_name: { type: DataTypes.STRING, allowNull: true },
    action: { type: DataTypes.STRING(40), allowNull: false },
    target_type: { type: DataTypes.STRING(20), allowNull: true },
    target_id: { type: DataTypes.STRING(64), allowNull: true },
    // What the target was called at the time, readable after it is deleted.
    target_label: { type: DataTypes.STRING, allowNull: true },
    details: { type: DataTypes.JSONB, allowNull: true },
  },
  {
    tableName: 'audit_log',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [{ fields: ['created_at'] }, { fields: ['action'] }],
  }
);

module.exports = { AuditEntry };
