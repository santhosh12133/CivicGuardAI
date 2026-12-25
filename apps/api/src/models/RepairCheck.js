const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');

// "Did the repair hold?" A visit to a finished repair: planned when an issue is
// resolved (services/repairs.js), filled in by the staff member who looks.

// Why it is planned. day_30, day_90: days after the repair. liability: a month
// before the contractor stops being liable. resident: someone said the problem
// is still there. rain: after a day of heavy rain. random: one repair in ten,
// so that nobody knows which ones are looked at. manual: staff asked for it.
const CHECK_KINDS = ['day_30', 'day_90', 'liability', 'resident', 'rain', 'random', 'manual'];
const CHECK_RESULTS = ['holding', 'failed', 'unclear', 'not_found'];

const RepairCheck = sequelize.define(
  'RepairCheck',
  {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    issue_id: { type: DataTypes.UUID, allowNull: false },
    kind: { type: DataTypes.STRING(12), allowNull: false, validate: { isIn: [CHECK_KINDS] } },
    due_on: { type: DataTypes.DATEONLY, allowNull: false },
    reason: { type: DataTypes.STRING(200), allowNull: true },
    // When the repair being checked was finished. An issue can be repaired twice.
    repaired_at: { type: DataTypes.DATE, allowNull: true },

    // Empty until someone has looked.
    result: { type: DataTypes.STRING(12), allowNull: true, validate: { isIn: [CHECK_RESULTS] } },
    note: { type: DataTypes.TEXT, allowNull: true },
    photo_url: { type: DataTypes.STRING, allowNull: true },
    // How far the visitor's phone was from the reported spot, if it said.
    distance_m: { type: DataTypes.INTEGER, allowNull: true },
    checked_by: { type: DataTypes.UUID, allowNull: true },
    checked_at: { type: DataTypes.DATE, allowNull: true },
    // Who had made the repair, as recorded at the visit.
    responsible_type: { type: DataTypes.STRING(12), allowNull: true },
    responsible_name: { type: DataTypes.STRING(120), allowNull: true },
    // The new photo against the one of the finished repair (services/helper.js).
    comparison: { type: DataTypes.JSONB, allowNull: true },
  },
  {
    tableName: 'repair_checks',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
    indexes: [
      // One open visit of each kind per issue, however often it is asked for.
      { name: 'repair_checks_pending', unique: true, fields: ['issue_id', 'kind'], where: { result: null } },
      { name: 'repair_checks_due', fields: ['due_on'], where: { result: null } },
      { fields: ['checked_at'] },
    ],
  }
);

module.exports = { RepairCheck, CHECK_KINDS, CHECK_RESULTS };
