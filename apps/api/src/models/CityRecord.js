const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// A complaint from the city's own files. Staff only: these are not reports
// made in CivicFix, and are never shown to the public. Names and phone numbers
// in the file are not kept (services/cityFiles.js).

// Why a closed complaint is on the list to check, most telling first.
const CHECK_REASONS = ['resident', 'still_to_do', 'other_agency', 'cannot_act', 'no_detail', 'high_risk', 'heavy_rain', 'random'];

const CityRecord = sequelize.define(
  'CityRecord',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    // The city's own number.
    ref: { type: DataTypes.STRING(64), allowNull: false },
    category: { type: DataTypes.STRING(30), allowNull: false },
    kind_text: { type: DataTypes.STRING(160), allowNull: true },
    ward: { type: DataTypes.STRING(120), allowNull: true },
    address: { type: DataTypes.STRING(300), allowNull: true },
    latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    filed_on: { type: DataTypes.DATEONLY, allowNull: false },
    closed: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    closed_on: { type: DataTypes.DATEONLY, allowNull: true },
    note: { type: DataTypes.TEXT, allowNull: true },
    contractor: { type: DataTypes.STRING(120), allowNull: true },
    job_code: { type: DataTypes.STRING(60), allowNull: true },
    liable_until: { type: DataTypes.DATEONLY, allowNull: true },

    // What the note says (services/noteReader.js).
    reading: { type: DataTypes.STRING(16), allowNull: true },
    agency: { type: DataTypes.STRING(120), allowNull: true },
    // How likely the problem is reported again within 90 days, 0 to 1, and why.
    risk: { type: DataTypes.REAL, allowNull: true },
    risk_reasons: { type: DataTypes.JSONB, allowNull: true },
    risk_on: { type: DataTypes.DATEONLY, allowNull: true },
    // One closure in ten is looked at whatever its note says.
    random_pick: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    check_reason: { type: DataTypes.STRING(16), allowNull: true },

    // What the resident told the city's helpline: is it really fixed? CivicFix
    // never learns who that was.
    resident_fixed: { type: DataTypes.BOOLEAN, allowNull: true },
    resident_on: { type: DataTypes.DATEONLY, allowNull: true },

    // open: another agency has it. confirmed: they repaired it, with a photo.
    handed_over: { type: DataTypes.STRING(10), allowNull: true },
    // What staff made of it.
    visited_at: { type: DataTypes.DATE, allowNull: true },
    visit_result: { type: DataTypes.STRING(16), allowNull: true },
    decision: { type: DataTypes.STRING(10), allowNull: true }, // approved or rejected
    decision_reason: { type: DataTypes.STRING(500), allowNull: true },
    decided_by: { type: DataTypes.UUID, allowNull: true },
    decided_at: { type: DataTypes.DATE, allowNull: true },
    // The report opened because a visit found the damage.
    issue_id: { type: DataTypes.UUID, allowNull: true },
    import_id: { type: DataTypes.UUID, allowNull: true },
  },
  {
    tableName: 'city_records',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    underscored: true,
    indexes: [
      { name: 'city_records_ref', unique: true, fields: ['ref'] },
      { name: 'city_records_waiting', fields: ['check_reason', 'filed_on'], where: { visited_at: null, decision: null, handed_over: null } },
      { name: 'city_records_ward', fields: ['ward', 'category', 'filed_on'] },
      { name: 'city_records_filed', fields: ['filed_on'] },
      { name: 'city_records_place', fields: ['latitude', 'longitude'] },
    ],
  }
);

module.exports = { CityRecord, CHECK_REASONS };
