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
