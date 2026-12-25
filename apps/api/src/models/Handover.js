const { DataTypes, Op } = require('sequelize');
const { sequelize } = require('../config/db');

// An issue, or a closed complaint from the city's files, that another agency has
// to repair. It stays open until they have confirmed the repair with a photo.
const Handover = sequelize.define(
  'Handover',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    // One of the two.
    issue_id: { type: DataTypes.UUID, allowNull: true },
    record_id: { type: DataTypes.INTEGER, allowNull: true },
    agency: { type: DataTypes.STRING(120), allowNull: false },
    // Their number for it. Often only known some days later.
    reference: { type: DataTypes.STRING(80), allowNull: true },
    sent_on: { type: DataTypes.DATEONLY, allowNull: false },
    note: { type: DataTypes.STRING(500), allowNull: true },
    created_by: { type: DataTypes.UUID, allowNull: true },
    // Empty while the agency has it. confirmed: repaired, with a photo. returned: they say it is not theirs.
    outcome: { type: DataTypes.STRING(10), allowNull: true },
    outcome_note: { type: DataTypes.STRING(500), allowNull: true },
    photo_url: { type: DataTypes.STRING, allowNull: true },
    closed_by: { type: DataTypes.UUID, allowNull: true },
    closed_at: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'handovers',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [
      { name: 'handovers_open', unique: true, fields: ['issue_id'], where: { outcome: { [Op.is]: null } } },
      { name: 'handovers_open_record', unique: true, fields: ['record_id'], where: { outcome: { [Op.is]: null } } },
      { fields: ['issue_id'] },
      { fields: ['record_id'] },
    ],
  }
);

module.exports = { Handover };
