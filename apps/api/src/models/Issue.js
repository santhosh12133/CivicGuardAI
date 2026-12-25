const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/db');
const { CATEGORY_IDS, DEFAULT_CATEGORY } = require('../constants/categories');

const statuses = ['Open', 'In Progress', 'Resolved'];
// Triage priority, lowest to highest.
const PRIORITIES = ['low', 'normal', 'high', 'urgent'];

const Issue = sequelize.define(
  'Issue',
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
    },
    title: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    photo_url: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    resolved_photo_url: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    latitude: {
      type: DataTypes.DECIMAL(9, 6),
      allowNull: false,
      validate: {
        min: -90,
        max: 90,
      },
    },
    longitude: {
      type: DataTypes.DECIMAL(9, 6),
      allowNull: false,
      validate: {
        min: -180,
        max: 180,
      },
    },
    address: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    // Perceptual hash of the uploaded image for duplicate/fake detection
    phash: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    // Whether staff still need to check the evidence (see services/evidence.js).
    needs_review: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    // Why it was flagged: ids from REVIEW_REASONS. Kept after the review.
    // Empty on reports flagged before reasons were recorded. Staff only.
    review_reasons: {
      type: DataTypes.ARRAY(DataTypes.STRING),
      allowNull: false,
      defaultValue: [],
    },
    // What the photo's metadata showed when it was checked. The metadata itself
    // is removed from the stored photo. Null for reports without an uploaded
    // photo, or made before this was recorded. Staff only.
    evidence: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    // The staff member who last checked the evidence, and when. Staff only.
    reviewed_by: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    reviewed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    // What kind of problem it is (see constants/categories.js). A string rather
    // than an ENUM so new categories need no database migration.
    category: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: DEFAULT_CATEGORY,
      validate: {
        isIn: [CATEGORY_IDS],
      },
    },
    // The citizen who reported it. Null for reports made before this was
    // recorded, or if the account is later removed.
    user_id: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    // Made up by the app for each report it sends, so sending the same report
    // again after a lost reply returns the first one (unique per reporter).
    client_ref: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    // How many other citizens said "I see this too" (rows in issue_supports).
    support_count: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    status: {
      type: DataTypes.ENUM(...statuses),
      allowNull: false,
      defaultValue: 'Open',
    },
    // Internal triage fields, visible to staff and admins only.
    // A string rather than an ENUM so adding a level needs no migration.
    priority: {
      type: DataTypes.STRING(10),
      allowNull: false,
      defaultValue: 'normal',
      validate: {
        isIn: [PRIORITIES],
      },
    },
    // The staff member or admin responsible. Null when unassigned or if the
    // account is removed.
    assigned_to: {
      type: DataTypes.UUID,
      allowNull: true,
    },
    // Target date for resolving the issue (calendar date, no time).
    due_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    // When it was last resolved. Null while it is not.
    resolved_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    // Who has to act if the repair fails (services/repairs.js): a contractor,
    // another agency or the city itself, and until when a contractor is liable
    // for defects. Staff only.
    responsible_type: {
      type: DataTypes.STRING(12),
      allowNull: true,
    },
    responsible_name: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    liable_until: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    // How likely the same problem is reported there again within 90 days of the
    // repair (services/risk.js), 0 to 1, and why. Staff only.
    risk: {
      type: DataTypes.REAL,
      allowNull: true,
    },
    risk_reasons: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
    // How urgent it looks from what is known, 0 to 100, and why
    // (services/urgency.js). Staff set the priority; this only suggests. Staff only.
    urgency: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    urgency_reasons: {
      type: DataTypes.JSONB,
      allowNull: true,
    },
  },
  {
    tableName: 'issues',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    underscored: true,
  }
);

module.exports = {
  Issue,
  statuses,
  PRIORITIES,
};
