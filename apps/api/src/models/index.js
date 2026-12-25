const { sequelize } = require('../config/db');
const { User, roles } = require('./User');
const { Issue, statuses, PRIORITIES } = require('./Issue');
const { IssueUpdate } = require('./IssueUpdate');
const { Photo } = require('./Photo');
const { Session } = require('./Session');
const { OtpCode } = require('./OtpCode');
const { IssueSupport } = require('./IssueSupport');
const { Notification } = require('./Notification');
const { AuditEntry } = require('./AuditEntry');
const { RepairCheck } = require('./RepairCheck');
const { RepairAnswer } = require('./RepairAnswer');

// Who reported an issue.
Issue.belongsTo(User, { as: 'reporter', foreignKey: 'user_id', onDelete: 'SET NULL' });
User.hasMany(Issue, { as: 'issues', foreignKey: 'user_id', onDelete: 'SET NULL' });

// The staff member or admin an issue is assigned to.
Issue.belongsTo(User, { as: 'assignee', foreignKey: 'assigned_to', onDelete: 'SET NULL' });

// The staff member or admin who checked an issue's evidence.
Issue.belongsTo(User, { as: 'reviewer', foreignKey: 'reviewed_by', onDelete: 'SET NULL' });

// An issue's timeline; removed together with the issue.
Issue.hasMany(IssueUpdate, { as: 'updates', foreignKey: 'issue_id', onDelete: 'CASCADE' });
IssueUpdate.belongsTo(Issue, { foreignKey: 'issue_id', onDelete: 'CASCADE' });
IssueUpdate.belongsTo(User, { as: 'author', foreignKey: 'user_id', onDelete: 'SET NULL' });

// "I see this too"; removed with the issue or the account.
IssueSupport.belongsTo(Issue, { foreignKey: 'issue_id', onDelete: 'CASCADE' });
IssueSupport.belongsTo(User, { foreignKey: 'user_id', onDelete: 'CASCADE' });

Notification.belongsTo(User, { foreignKey: 'user_id', onDelete: 'CASCADE' });
Notification.belongsTo(Issue, { as: 'issue', foreignKey: 'issue_id', onDelete: 'CASCADE' });

// Visits to finished repairs, and what residents say about them.
Issue.hasMany(RepairCheck, { as: 'repair_checks', foreignKey: 'issue_id', onDelete: 'CASCADE' });
RepairCheck.belongsTo(Issue, { as: 'issue', foreignKey: 'issue_id', onDelete: 'CASCADE' });
RepairCheck.belongsTo(User, { as: 'checker', foreignKey: 'checked_by', onDelete: 'SET NULL' });
RepairAnswer.belongsTo(Issue, { as: 'issue', foreignKey: 'issue_id', onDelete: 'CASCADE' });
RepairAnswer.belongsTo(User, { foreignKey: 'user_id', onDelete: 'CASCADE' });

AuditEntry.belongsTo(User, { as: 'actor', foreignKey: 'actor_id', onDelete: 'SET NULL' });

// Signed-in devices; removed with the account.
Session.belongsTo(User, { foreignKey: 'user_id', onDelete: 'CASCADE' });
User.hasMany(Session, { foreignKey: 'user_id', onDelete: 'CASCADE' });

module.exports = {
  sequelize,
  User,
  Issue,
  IssueUpdate,
  Photo,
  Session,
  OtpCode,
  IssueSupport,
  Notification,
  AuditEntry,
  RepairCheck,
  RepairAnswer,
  roles,
  statuses,
  PRIORITIES,
};
