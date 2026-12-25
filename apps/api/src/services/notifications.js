const { IssueSupport, Notification } = require('../models');

const STATUS_TEXT = {
  Open: { title: 'Reopened', body: 'The city team has opened this report again.' },
  'In Progress': { title: 'Work has started', body: 'The city team is working on it.' },
  Resolved: { title: 'Fixed', body: 'The city team marked this report as resolved. Is it really fixed? Open it to tell us.' },
};

/**
 * Tells the reporter and everyone who supports the issue that something they
 * can see has changed: a new status, a note or a photo. The person who made
 * the change is not told about it.
 */
const notifyFollowers = async (issue, { actorId, status, note, photo, transaction }) => {
  if (!status && !note && !photo) return 0;
  const supporters = await IssueSupport.findAll({
    where: { issue_id: issue.id },
    attributes: ['user_id'],
    raw: true,
    transaction,
  });
  const people = new Set([issue.user_id, ...supporters.map((row) => row.user_id)]);
  people.delete(null);
  people.delete(actorId);
  if (!people.size) return 0;

  const text = STATUS_TEXT[status];
  const prefix = text ? text.title : 'Update';
  const body = note || (text && text.body) || 'The city team added a photo.';
  await Notification.bulkCreate(
    [...people].map((userId) => ({
      user_id: userId,
      issue_id: issue.id,
      type: status ? 'status' : 'update',
      title: `${prefix}: ${issue.title}`.slice(0, 255),
      body,
    })),
    { transaction }
  );
  return people.size;
};

/** Tells a staff member that an issue is now theirs. */
const notifyAssignee = async (issue, { actorId, assigneeId, transaction }) => {
  if (!assigneeId || assigneeId === actorId) return;
  await Notification.create(
    {
      user_id: assigneeId,
      issue_id: issue.id,
      type: 'assigned',
      title: `Assigned to you: ${issue.title}`.slice(0, 255),
      body: issue.address || null,
    },
    { transaction }
  );
};

/** Tells the staff member who handles an issue that a resident says it is not fixed. */
const notifyNotFixed = async (issue, { actorId, transaction }) => {
  if (!issue.assigned_to || issue.assigned_to === actorId) return;
  await Notification.create(
    {
      user_id: issue.assigned_to,
      issue_id: issue.id,
      type: 'update',
      title: `Not fixed, says a resident: ${issue.title}`.slice(0, 255),
      body: 'A visit is waiting under Repair checks.',
    },
    { transaction }
  );
};

module.exports = { notifyFollowers, notifyAssignee, notifyNotFixed };
