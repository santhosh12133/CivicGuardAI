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
const { Setting } = require('./Setting');
const { CityImport } = require('./CityImport');
const { CityRecord } = require('./CityRecord');
const { SiteVisit } = require('./SiteVisit');
const { Work, Place, RainDay } = require('./CityData');
const { Handover } = require('./Handover');
const { RiskModel, RiskCheck } = require('./Risk');
const { RestoreTest } = require('./RestoreTest');
const { Trial, TrialSite, TrialDay, TrialFault } = require('./Trial');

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

// The city's own complaints, and what visits to them found. What was recorded
// stays when a staff account is deleted; only the name goes.
CityRecord.belongsTo(Issue, { as: 'issue', foreignKey: 'issue_id', onDelete: 'SET NULL' });
CityRecord.belongsTo(User, { as: 'decider', foreignKey: 'decided_by', onDelete: 'SET NULL' });
CityImport.belongsTo(User, { as: 'creator', foreignKey: 'created_by', onDelete: 'SET NULL' });
CityRecord.hasMany(SiteVisit, { as: 'visits', foreignKey: 'record_id', onDelete: 'CASCADE' });
SiteVisit.belongsTo(CityRecord, { as: 'record', foreignKey: 'record_id', onDelete: 'CASCADE' });
SiteVisit.belongsTo(User, { as: 'visitor', foreignKey: 'visited_by', onDelete: 'SET NULL' });

Issue.hasMany(Handover, { as: 'handovers', foreignKey: 'issue_id', onDelete: 'CASCADE' });
Handover.belongsTo(Issue, { as: 'issue', foreignKey: 'issue_id', onDelete: 'CASCADE' });
CityRecord.hasMany(Handover, { as: 'handovers', foreignKey: 'record_id', onDelete: 'CASCADE' });
Handover.belongsTo(CityRecord, { as: 'record', foreignKey: 'record_id', onDelete: 'CASCADE' });
Handover.belongsTo(User, { as: 'sender', foreignKey: 'created_by', onDelete: 'SET NULL' });

Trial.hasMany(TrialSite, { as: 'sites', foreignKey: 'trial_id', onDelete: 'CASCADE' });
TrialSite.belongsTo(Trial, { as: 'trial', foreignKey: 'trial_id', onDelete: 'CASCADE' });
TrialSite.belongsTo(CityRecord, { as: 'record', foreignKey: 'record_id', onDelete: 'RESTRICT' });
SiteVisit.belongsTo(TrialSite, { as: 'trial_site', foreignKey: 'trial_site_id', onDelete: 'CASCADE' });
TrialSite.hasMany(SiteVisit, { as: 'visits', foreignKey: 'trial_site_id', onDelete: 'CASCADE' });
Trial.hasMany(TrialDay, { as: 'days', foreignKey: 'trial_id', onDelete: 'CASCADE' });
Trial.hasMany(TrialFault, { as: 'faults', foreignKey: 'trial_id', onDelete: 'CASCADE' });
Trial.belongsTo(User, { as: 'engineer', foreignKey: 'engineer_id', onDelete: 'SET NULL' });
Trial.belongsTo(User, { as: 'second_engineer', foreignKey: 'second_engineer_id', onDelete: 'SET NULL' });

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
  Setting,
  CityImport,
  CityRecord,
  SiteVisit,
  Work,
  Place,
  RainDay,
  Handover,
  RiskModel,
  RiskCheck,
  RestoreTest,
  Trial,
  TrialSite,
  TrialDay,
  TrialFault,
  roles,
  statuses,
  PRIORITIES,
};
