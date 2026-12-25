const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

const created = { timestamps: true, createdAt: 'created_at', updatedAt: false, underscored: true };

// A fair trial in one ward: does the list find more failed repairs than chance?
// Which list a site comes from is sealed until the trial is finished.
const Trial = sequelize.define(
  'Trial',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    wards: { type: DataTypes.ARRAY(DataTypes.STRING), allowNull: false, defaultValue: [] }, // empty: all
    category: { type: DataTypes.STRING(30), allowNull: true },
    status: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'running' }, // running, finished
    starts_on: { type: DataTypes.DATEONLY, allowNull: false },
    working_days: { type: DataTypes.INTEGER, allowNull: false },
    ranked_sites: { type: DataTypes.INTEGER, allowNull: false },
    random_sites: { type: DataTypes.INTEGER, allowNull: false },
    second_sites: { type: DataTypes.INTEGER, allowNull: false },
    engineer_id: { type: DataTypes.UUID, allowNull: true },
    second_engineer_id: { type: DataTypes.UUID, allowNull: true },
    // How the first list was ranked: "risk" or "notes and history" when there is no model.
    ranked_by: { type: DataTypes.STRING(20), allowNull: false },
    // SHA-256 of the sealed list, shown from the first day. The list itself, with
    // the secret that went into it, is only given out at the end.
    seal: { type: DataTypes.STRING(64), allowNull: false },
    sealed: { type: DataTypes.TEXT, allowNull: false },
    created_by: { type: DataTypes.UUID, allowNull: true },
    finished_at: { type: DataTypes.DATE, allowNull: true },
    finish_reason: { type: DataTypes.STRING(500), allowNull: true },
  },
  { ...created, tableName: 'trials' }
);

const TrialSite = sequelize.define(
  'TrialSite',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    trial_id: { type: DataTypes.UUID, allowNull: false },
    number: { type: DataTypes.INTEGER, allowNull: false },
    record_id: { type: DataTypes.INTEGER, allowNull: false },
    second: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // also for the second engineer
  },
  {
    ...created,
    tableName: 'trial_sites',
    indexes: [{ name: 'trial_sites_number', unique: true, fields: ['trial_id', 'number'] }, { fields: ['record_id'] }],
  }
);

// The daily log and the list of faults.
const TrialDay = sequelize.define(
  'TrialDay',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    trial_id: { type: DataTypes.UUID, allowNull: false },
    day: { type: DataTypes.DATEONLY, allowNull: false },
    used: { type: DataTypes.BOOLEAN, allowNull: false },
    note: { type: DataTypes.STRING(500), allowNull: true },
    written_by: { type: DataTypes.UUID, allowNull: true },
  },
  { ...created, tableName: 'trial_days', indexes: [{ name: 'trial_days_once', unique: true, fields: ['trial_id', 'day'] }] }
);
const TrialFault = sequelize.define(
  'TrialFault',
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    trial_id: { type: DataTypes.UUID, allowNull: false },
    day: { type: DataTypes.DATEONLY, allowNull: false },
    what: { type: DataTypes.STRING(500), allowNull: false },
    fixed: { type: DataTypes.STRING(500), allowNull: true },
    day_lost: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    written_by: { type: DataTypes.UUID, allowNull: true },
  },
  { ...created, tableName: 'trial_faults', indexes: [{ fields: ['trial_id'] }] }
);

module.exports = { Trial, TrialSite, TrialDay, TrialFault };
