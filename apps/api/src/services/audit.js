const { AuditEntry, User } = require('../models');

const ACTIONS = {
  STAFF_CREATED: 'staff.created',
  ROLE_CHANGED: 'staff.role_changed',
  PASSWORD_RESET: 'staff.password_reset',
  ACCOUNT_DELETED: 'account.deleted',
  ISSUE_TRIAGED: 'issue.triaged',
  ISSUE_REVIEWED: 'issue.reviewed',
  ISSUE_DELETED: 'issue.deleted',
  ISSUES_EXPORTED: 'issues.exported',
  REPAIR_CHECKED: 'repair.checked',
  REPAIR_CHECK_PLANNED: 'repair.check_planned',
  NOTICE_SENT: 'notice.sent',
  NOTICE_REJECTED: 'notice.rejected',
  HANDED_OVER: 'handover.sent',
  HANDOVER_UPDATED: 'handover.updated',
  HANDOVER_CONFIRMED: 'handover.confirmed',
  HANDOVER_RETURNED: 'handover.returned',
  CITY_EXPORTED: 'city.exported',
  DATA_HANDED_OUT: 'data.handed_out',
  CITY_FILE_READ: 'city.file_read',
  CITY_FILE_REMOVED: 'city.file_removed',
  CITY_DRAFT_APPROVED: 'city.draft_approved',
  CITY_DRAFT_REJECTED: 'city.draft_rejected',
  CITY_VISITED: 'city.visited',
  NOTE_RULES_CHANGED: 'settings.note_rules',
  RAIN_RECORDED: 'settings.rain',
  RISK_LEARNED: 'risk.learned',
  TRIAL_STARTED: 'trial.started',
  TRIAL_FINISHED: 'trial.finished',
};

/**
 * Records an action. Pass the transaction of the change itself, so that
 * neither is ever saved without the other. Never put passwords, codes or
 * citizens' contact details in `details`.
 */
const record = async (action, { actorId = null, target = {}, details = null, transaction } = {}) => {
  const actor = actorId ? await User.findByPk(actorId, { attributes: ['name'], transaction }) : null;
  return AuditEntry.create(
    {
      actor_id: actor ? actorId : null,
      actor_name: actor ? actor.name : null,
      action,
      target_type: target.type || null,
      target_id: target.id ? String(target.id) : null,
      target_label: target.label ? String(target.label).slice(0, 255) : null,
      details,
    },
    { transaction }
  );
};

module.exports = { ACTIONS, record };
