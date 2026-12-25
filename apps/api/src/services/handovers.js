const { Handover, User } = require('../models');

/** All hand-overs of an issue ({ issue_id }) or of a complaint ({ record_id }), the open one first. */
const handoversOf = async (subject) => {
  const rows = await Handover.findAll({
    where: subject, include: [{ model: User, as: 'sender', attributes: ['id', 'name'] }],
    order: [['closed_at', 'DESC NULLS FIRST'], ['created_at', 'DESC']],
  });
  return rows.map((row) => ({
    id: row.id, agency: row.agency, reference: row.reference, sent_on: row.sent_on, note: row.note, outcome: row.outcome,
    outcome_note: row.outcome_note, photo_url: row.photo_url, closed_at: row.closed_at, sent_by: row.sender ? { id: row.sender.id, name: row.sender.name } : null,
  }));
};

module.exports = { handoversOf };
