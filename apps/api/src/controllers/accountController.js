const bcrypt = require('bcryptjs');
const { Op, literal } = require('sequelize');
const {
  Issue, IssueSupport, IssueUpdate, Notification, OtpCode, RepairAnswer, Session, User, sequelize,
} = require('../models');
const otp = require('../services/otp');
const audit = require('../services/audit');
const { deleteUnusedPhotos } = require('../services/photoUses');

// ---------------------------------------------------------------- my data

const buildExport = async (user) => {
  const own = { user_id: user.id };
  const [reports, supports, notifications, sessions, notes, answers] = await Promise.all([
    Issue.findAll({ where: own, order: [['created_at', 'ASC']] }),
    IssueSupport.findAll({ where: own, include: [{ model: Issue, attributes: ['title'] }] }),
    Notification.findAll({ where: own, order: [['created_at', 'ASC']] }),
    Session.findAll({ where: own, order: [['created_at', 'ASC']] }),
    IssueUpdate.findAll({ where: { ...own, note: { [Op.ne]: null } }, order: [['created_at', 'ASC']] }),
    RepairAnswer.findAll({ where: own, include: [{ model: Issue, as: 'issue', attributes: ['title'] }] }),
  ]);
  return {
    exported_at: new Date().toISOString(),
    account: {
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      signs_in_with: [user.password && 'password', user.google_id && 'google', user.phone && 'phone'].filter(Boolean),
      created_at: user.created_at,
    },
    reports: reports.map((issue) => ({
      id: issue.id,
      title: issue.title,
      description: issue.description,
      category: issue.category,
      status: issue.status,
      latitude: Number(issue.latitude),
      longitude: Number(issue.longitude),
      address: issue.address,
      photo_url: issue.photo_url,
      photo_taken_at: issue.evidence?.captured_at || null,
      reported_at: issue.created_at,
    })),
    supported_reports: supports.map((row) => ({ id: row.issue_id, title: row.Issue?.title, supported_at: row.created_at })),
    repair_answers: answers.map((row) => ({ report_id: row.issue_id, title: row.issue?.title, fixed: row.fixed, answered_at: row.updated_at })),
    notes_written: notes.map((row) => ({ report_id: row.issue_id, note: row.note, written_at: row.created_at })),
    notifications: notifications.map((row) => ({ title: row.title, body: row.body, sent_at: row.created_at, read_at: row.read_at })),
    sign_ins: sessions.map((row) => ({
      method: row.method, device: row.user_agent, ip: row.ip, started_at: row.created_at, last_used_at: row.last_used_at,
    })),
  };
};

const sendExport = async (user, res) => {
  const data = await buildExport(user);
  res.set('Content-Type', 'application/json; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="civicfix-my-data.json"');
  res.set('Cache-Control', 'no-store');
  return res.send(JSON.stringify(data, null, 2));
};

// GET /api/account/export: everything stored about the signed-in person
const exportMyData = async (req, res, next) => {
  try {
    return await sendExport(await User.findByPk(req.user.userId), res);
  } catch (error) {
    return next(error);
  }
};

// POST /api/account/export-link: a link the phone's browser can open to save
// the file. The browser has no access token, so the link carries a random code
// that works once, for two minutes.
const createExportLink = async (req, res, next) => {
  try {
    const issued = await otp.issueCode('data_export', req.user.userId);
    if (issued.error) return res.status(429).json({ message: 'Too many downloads. Please try again later.' });
    const base = (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    return res.json({ url: `${base}/api/account/export/${issued.code}`, expiresIn: issued.expiresIn });
  } catch (error) {
    return next(error);
  }
};

// GET /api/account/export/:code
const downloadExport = async (req, res, next) => {
  try {
    const result = await otp.verifyCode('data_export', null, req.params.code);
    const user = result.ok ? await User.findByPk(result.target) : null;
    if (!user) return res.status(410).type('text').send('This download link has expired. Ask for a new one in the app.');
    return await sendExport(user, res);
  } catch (error) {
    return next(error);
  }
};

// ---------------------------------------------------------------- delete my account

// The timeline holds nothing but the report itself. A reopened report is
// "Open" again, yet the city has worked on it.
const NOTHING_HAPPENED = literal(`NOT EXISTS (
  SELECT 1 FROM issue_updates u WHERE u.issue_id = "Issue"."id"
     AND (u.from_status IS NOT NULL OR u.note IS NOT NULL OR u.photo_url IS NOT NULL))`);

/**
 * DELETE /api/account { password } or, for accounts without one, { confirm: "DELETE" }
 *
 * Removes the person: account, sign-ins, notifications, supports and codes.
 * Their reports stay, because the city works on them, but no longer say who
 * made them. With delete_reports: true, reports nobody has started on go too.
 */
const deleteAccount = async (req, res, next) => {
  try {
    const user = await User.findByPk(req.user.userId);
    if (user.role !== 'citizen') {
      return res.status(403).json({ message: 'Staff accounts are managed by an administrator. Ask one to remove your staff access first.' });
    }
    const { password, confirm, delete_reports: deleteReports } = req.body || {};
    if (user.password) {
      if (typeof password !== 'string' || !(await bcrypt.compare(password, user.password))) {
        return res.status(400).json({ message: 'That password is not correct.' });
      }
    } else if (confirm !== 'DELETE') {
      return res.status(400).json({ message: 'Type DELETE to confirm.' });
    }

    const photoUrls = [];
    await sequelize.transaction(async (transaction) => {
      if (deleteReports === true) {
        const unstarted = await Issue.findAll({
          // Others rely on a report they support, so those stay as well.
          where: {
            user_id: user.id, status: 'Open', assigned_to: null, support_count: 0, [Op.and]: [NOTHING_HAPPENED],
          },
          attributes: ['id', 'photo_url'],
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        photoUrls.push(...unstarted.map((issue) => issue.photo_url).filter(Boolean));
        const ids = unstarted.map((issue) => issue.id);
        await IssueUpdate.destroy({ where: { issue_id: ids }, transaction });
        await Issue.destroy({ where: { id: ids }, transaction });
      }
      const supported = await IssueSupport.findAll({
        where: { user_id: user.id }, attributes: ['issue_id'], order: [['issue_id', 'ASC']], raw: true, transaction,
      });
      const supportedIds = supported.map((row) => row.issue_id);
      if (supportedIds.length) {
        // Same lock as adding a support, so the counts below can't go wrong.
        await Issue.findAll({
          where: { id: supportedIds }, attributes: ['id'], order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE,
        });
      }
      await OtpCode.destroy({
        where: { target: [user.id, user.email, user.phone].filter(Boolean) },
        transaction,
      });
      await user.destroy({ transaction }); // the database removes or detaches the rest
      if (supportedIds.length) {
        await sequelize.query(
          `UPDATE issues SET support_count =
                  (SELECT COUNT(*) FROM issue_supports WHERE issue_supports.issue_id = issues.id)
            WHERE id IN (:supportedIds)`,
          { replacements: { supportedIds }, transaction }
        );
      }
      // That it happened, not who it was.
      await audit.record(audit.ACTIONS.ACCOUNT_DELETED, {
        details: { by: 'account owner', reports_deleted: photoUrls.length },
        transaction,
      });
    });

    await deleteUnusedPhotos(photoUrls).catch((error) => console.warn('Could not remove photos of a deleted account:', error.message));
    return res.json({ message: 'Your account has been deleted.' });
  } catch (error) {
    return next(error);
  }
};

module.exports = { exportMyData, createExportLink, downloadExport, deleteAccount };
