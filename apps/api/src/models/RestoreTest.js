const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// Proof that the newest backup can really be restored (deploy/restore-test.sh).
const RestoreTest = sequelize.define(
  'RestoreTest',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    backup: { type: DataTypes.STRING(200), allowNull: false },
    backup_at: { type: DataTypes.DATE, allowNull: true },
    ok: { type: DataTypes.BOOLEAN, allowNull: false },
    message: { type: DataTypes.STRING(500), allowNull: true },
    counts: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} }, // rows per table in the restored copy
    seconds: { type: DataTypes.INTEGER, allowNull: true },
  },
  { tableName: 'restore_tests', timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true }
);

module.exports = { RestoreTest };
