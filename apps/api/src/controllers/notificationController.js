const { validationResult } = require('express-validator');
const { Op } = require('sequelize');
const { Issue, Notification } = require('../models');

const shape = (row) => ({
  id: row.id,
  type: row.type,
  title: row.title,
  body: row.body,
  issue: { id: row.issue_id, status: row.issue ? row.issue.status : null },
  read: Boolean(row.read_at),
  created_at: row.created_at,
});

const countUnread = (userId) => Notification.count({ where: { user_id: userId, read_at: null } });

// GET /api/notifications?limit=30&offset=0, newest first
const getNotifications = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    const { rows, count } = await Notification.findAndCountAll({
      where: { user_id: req.user.userId },
      include: [{ model: Issue, as: 'issue', attributes: ['status'] }],
      order: [['created_at', 'DESC'], ['id', 'DESC']],
      limit: Number(req.query.limit || 30),
      offset: Number(req.query.offset || 0),
    });
    res.set('X-Total-Count', String(count));
    return res.json({ unread: await countUnread(req.user.userId), items: rows.map(shape) });
  } catch (error) {
    return next(error);
  }
};

// GET /api/notifications/unread: for the badge, so it is cheap to ask often
const getUnread = async (req, res, next) => {
  try {
    return res.json({ unread: await countUnread(req.user.userId) });
  } catch (error) {
    return next(error);
  }
};

// POST /api/notifications/read { ids?: [...] }: all of them when ids is left out
const markRead = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    const where = { user_id: req.user.userId, read_at: null };
    if (req.body?.ids !== undefined) where.id = { [Op.in]: req.body.ids };
    await Notification.update({ read_at: new Date() }, { where });
    return res.json({ unread: await countUnread(req.user.userId) });
  } catch (error) {
    return next(error);
  }
};

module.exports = { getNotifications, getUnread, markRead };
