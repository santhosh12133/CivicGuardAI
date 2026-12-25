const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const created = { timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true };

// What the helper service learned from the city's closed complaints. The newest one is used.
const RiskModel = sequelize.define(
  'RiskModel',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    payload: { type: DataTypes.JSONB, allowNull: false },
    metrics: { type: DataTypes.JSONB, allowNull: false },
    // Set when the monthly check finds that it no longer works: staff then decide by hand.
    paused_at: { type: DataTypes.DATE, allowNull: true },
    paused_reason: { type: DataTypes.STRING(300), allowNull: true },
    created_by: { type: DataTypes.UUID, allowNull: true },
  },
  { ...created, tableName: 'risk_models' }
);

// Every month: what became of the closures that were scored more than 90 days ago.
const RiskCheck = sequelize.define(
  'RiskCheck',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    month: { type: DataTypes.DATEONLY, allowNull: false, unique: true },
    model_id: { type: DataTypes.INTEGER, allowNull: true },
    closures: { type: DataTypes.INTEGER, allowNull: false },
    repeat_rate: { type: DataTypes.REAL, allowNull: true },
    top_rate: { type: DataTypes.REAL, allowNull: true }, // among the tenth with the highest risk
    ok: { type: DataTypes.BOOLEAN, allowNull: true }, // null: too few closures to say
  },
  { ...created, tableName: 'risk_checks' }
);

module.exports = { RiskModel, RiskCheck };
