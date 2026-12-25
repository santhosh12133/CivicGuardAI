const { validationResult } = require('express-validator');
const { Op, fn, col, QueryTypes } = require('sequelize');
const { Issue, IssueUpdate, User, sequelize, statuses, PRIORITIES } = require('../models');
const { CATEGORIES, CATEGORY_IDS, DEFAULT_CATEGORY } = require('../constants/categories');
const {
  STAFF_ROLES,
  OVERDUE_AFTER_DAYS,
  isStaff,
  staffListIncludes,
  detailIncludes,
  detailOrder,
  serializeIssue,
} = require('../utils/serializeIssue');
const { reverseGeocode } = require('../utils/geocoding');
const { computePHash } = require('../utils/phash');
const { stripMetadata } = require('../utils/photoMetadata');
const { savePhoto, deletePhotos } = require('../utils/photoStore');
const { REVIEW_REASONS, checkPhoto } = require('../services/evidence');
const { hasSimilarPhoto, findPossibleDuplicates } = require('../services/duplicates');

// Unresolved and past the due date, or (without a due date) older than OVERDUE_AFTER_DAYS.
// Must match isOverdue() in utils/serializeIssue.js.
const overdueWhere = () => ({
  status: { [Op.ne]: 'Resolved' },
  [Op.or]: [
    { due_date: { [Op.lt]: new Date().toISOString().slice(0, 10) } },
    {
      due_date: null,
      created_at: { [Op.lt]: new Date(Date.now() - OVERDUE_AFTER_DAYS * 24 * 60 * 60 * 1000) },
    },
  ],
});

const isValidTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
const isoDate = (date) => date.toISOString().slice(0, 10);

// Public URL of an uploaded photo. API_HOST / API_PROTOCOL are for servers
// reached through a tunnel or proxy that hides the public address.
const uploadUrl = (req) => {
  const host = process.env.API_HOST || req.get('host');
  const protocol = process.env.API_PROTOCOL || req.protocol || 'http';
  return `${protocol}://${host}/uploads/${req.file.filename}`;
};

// Photos are public, so nothing is stored until its metadata is gone.
// Resolves to false when that isn't possible.
const storePhoto = async (file) => {
  try {
    await stripMetadata(file.path);
  } catch (error) {
    console.warn('Could not remove photo metadata:', error.message);
    return false;
  }
  await savePhoto(file);
  return true;
};
const PHOTO_NOT_PROCESSED = 'This photo could not be processed. Please take a new one and try again.';

// Shapes an issue for the person asking. Staff also get the reports that may
// describe the same problem.
const issueDetail = async (id, viewer) => {
  const issue = await Issue.findByPk(id, { include: detailIncludes, order: detailOrder });
  if (!issue) return null;
  const detail = serializeIssue(issue, viewer);
  if (isStaff(viewer)) detail.possible_duplicates = await findPossibleDuplicates(issue);
  return detail;
};

const createIssue = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { title, description } = req.body;
    const category = req.body.category || DEFAULT_CATEGORY;
    // The route has already checked that these are numbers in range.
    const latitude = Number(req.body.latitude);
    const longitude = Number(req.body.longitude);

    // Anything that could not be confirmed is listed here for staff to check.
    const reasons = [];
    let photoUrl = null;
    let evidence = null;
    let phash = null;

    if (req.file) {
      const check = await checkPhoto(req.file.path, { latitude, longitude });
      if (!check.ok) {
        return res.status(400).json({ message: check.message });
      }
      reasons.push(...check.reasons);
      evidence = check.evidence;
      photoUrl = uploadUrl(req);

      // A repeated photo is flagged, never blocked: two people may photograph
      // the same pothole.
      try {
        phash = await computePHash(req.file.path);
        if (await hasSimilarPhoto(phash)) reasons.push(REVIEW_REASONS.SIMILAR_PHOTO);
      } catch (error) {
        console.warn('Could not compare the photo with earlier reports:', error.message);
        reasons.push(REVIEW_REASONS.DUPLICATE_CHECK_FAILED);
      }
    } else if (req.body.photo_url) {
      // Older clients may send a link; there is no metadata to check.
      photoUrl = req.body.photo_url;
      reasons.push(REVIEW_REASONS.REMOTE_PHOTO);
    } else {
      reasons.push(REVIEW_REASONS.NO_PHOTO);
    }

    // Persist the photo before the issue, so a stored photo_url always resolves.
    // If anything below fails, the upload middleware removes it again.
    if (req.file && !(await storePhoto(req.file))) {
      return res.status(400).json({ message: PHOTO_NOT_PROCESSED });
    }

    // Last, because it calls an outside service that can take seconds: a
    // rejected photo gets its answer without waiting for an address.
    const address = await reverseGeocode(latitude, longitude);

    const issue = await sequelize.transaction(async (transaction) => {
      const created = await Issue.create(
        {
          title,
          description,
          category,
          user_id: req.user.userId,
          photo_url: photoUrl,
          latitude,
          longitude,
          address,
          // Every new report starts Open; only staff/admin move it on (PUT).
          status: 'Open',
          needs_review: reasons.length > 0,
          review_reasons: reasons,
          evidence,
          phash,
        },
        { transaction }
      );
      // First entry of the public timeline.
      await IssueUpdate.create(
        { issue_id: created.id, user_id: req.user.userId, to_status: 'Open' },
        { transaction }
      );
      return created;
    });

    return res.status(201).json(await issueDetail(issue.id, req.user));
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues?status=Open&category=pothole&mine=true&needs_review=true
const getIssues = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const where = {};
    if (req.query.status) where.status = req.query.status;
    if (req.query.category) where.category = req.query.category;
    if (req.query.needs_review === 'true') where.needs_review = true;
    if (req.query.mine === 'true') {
      if (!req.user) {
        return res.status(401).json({ message: 'Sign in to see your reports' });
      }
      where.user_id = req.user.userId;
    }

    // Triage filters (staff and admins only).
    const { assigned_to: assignedTo, priority, overdue } = req.query;
    if ((assignedTo || priority || overdue) && !isStaff(req.user)) {
      return res.status(403).json({ message: 'Only staff can filter by assignment, priority or due date' });
    }
    if (assignedTo === 'me') where.assigned_to = req.user.userId;
    else if (assignedTo === 'none') where.assigned_to = null;
    else if (assignedTo) where.assigned_to = assignedTo;
    if (priority) where.priority = priority;
    if (overdue === 'true') Object.assign(where, overdueWhere());

    const issues = await Issue.findAll({
      where,
      include: isStaff(req.user) ? staffListIncludes : [],
      order: [['created_at', 'DESC']],
    });
    return res.json(issues.map((issue) => serializeIssue(issue, req.user)));
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues/categories
const getCategories = (req, res) => res.json(CATEGORIES);

// People an issue can be assigned to: every staff member and admin.
const getAssignees = async (req, res, next) => {
  try {
    const users = await User.findAll({
      where: { role: STAFF_ROLES },
      attributes: ['id', 'name', 'role'],
      order: [['name', 'ASC']],
    });
    return res.json(users.map((user) => ({ id: user.id, name: user.name, role: user.role })));
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues/stats (staff/admin)
const MAX_RANGE_DAYS = 366;

/**
 * Dashboard statistics. Totals are for all issues; `range` covers ?from=YYYY-MM-DD&to=YYYY-MM-DD
 * (default: the last 30 days), with days counted in ?tz (an IANA time zone, default UTC).
 */
const getStats = async (req, res, next) => {
  try {
    const tz = req.query.tz || 'UTC';
    if (!isValidTimeZone(tz)) return res.status(400).json({ message: 'Unknown time zone' });
    const to = req.query.to || isoDate(new Date());
    const from = req.query.from || isoDate(new Date(Date.parse(`${to}T00:00:00Z`) - 29 * 24 * 60 * 60 * 1000));
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRe.test(from) || !dateRe.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) {
      return res.status(400).json({ message: 'from and to must be dates (YYYY-MM-DD)' });
    }
    const days = (Date.parse(to) - Date.parse(from)) / (24 * 60 * 60 * 1000) + 1;
    if (days < 1 || days > MAX_RANGE_DAYS) {
      return res.status(400).json({ message: `The range must be 1 to ${MAX_RANGE_DAYS} days, with from before to` });
    }

    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const unresolved = { status: { [Op.ne]: 'Resolved' } };
    const replacements = { from, to, tz };
    // Each issue's first move to "Resolved".
    const firstResolved = `SELECT issue_id, MIN(created_at) AS resolved_at
                             FROM issue_updates WHERE to_status = 'Resolved' GROUP BY issue_id`;
    const localDay = (column) => `CAST((${column} AT TIME ZONE :tz) AS date)`;
    const inRange = (column) => `${localDay(column)} BETWEEN CAST(:from AS date) AND CAST(:to AS date)`;

    const countBy = async (column, where = {}) => {
      const rows = await Issue.findAll({
        where,
        attributes: [column, [fn('COUNT', col('id')), 'count']],
        group: [column],
        raw: true,
      });
      return Object.fromEntries(rows.map((row) => [row[column], Number(row.count)]));
    };

    const [
      byStatusRaw, byCategoryRaw, byPriorityRaw, total, needsReview, reportedLast7, resolvedLast7, overdue, avgRows,
      mine, unassigned, workload, series, rangeCategoryRows, rangeAvgRows,
    ] = await Promise.all([
      countBy('status'),
      countBy('category'),
      countBy('priority', unresolved),
      Issue.count(),
      Issue.count({ where: { needs_review: true, ...unresolved } }),
      Issue.count({ where: { created_at: { [Op.gte]: weekAgo } } }),
      IssueUpdate.count({
        where: { to_status: 'Resolved', created_at: { [Op.gte]: weekAgo } },
        distinct: true,
        col: 'issue_id',
      }),
      Issue.count({ where: overdueWhere() }),
      // Time from report to the first "Resolved" for issues that are resolved now.
      sequelize.query(
        `SELECT AVG(EXTRACT(EPOCH FROM (u.resolved_at - i.created_at))) / 3600 AS hours
           FROM issues i JOIN (${firstResolved}) u ON u.issue_id = i.id
          WHERE i.status = 'Resolved'`,
        { type: QueryTypes.SELECT }
      ),
      Issue.count({ where: { assigned_to: req.user.userId, ...unresolved } }),
      Issue.count({ where: { assigned_to: null, ...unresolved } }),
      // Unresolved issues per assignee.
      sequelize.query(
        `SELECT u.id, u.name,
                COUNT(*) FILTER (WHERE i.status = 'Open') AS open,
                COUNT(*) FILTER (WHERE i.status = 'In Progress') AS in_progress
           FROM issues i JOIN users u ON u.id = i.assigned_to
          WHERE i.status <> 'Resolved'
          GROUP BY u.id, u.name ORDER BY COUNT(*) DESC, u.name`,
        { type: QueryTypes.SELECT }
      ),
      // Reported and resolved per day in the range, including days with none.
      sequelize.query(
        `WITH days AS (
           SELECT CAST(d AS date) AS day
             FROM generate_series(CAST(:from AS date), CAST(:to AS date), interval '1 day') AS d),
         reported AS (
           SELECT ${localDay('created_at')} AS day, COUNT(*) AS n FROM issues
            WHERE ${inRange('created_at')} GROUP BY 1),
         resolved AS (
           SELECT ${localDay('resolved_at')} AS day, COUNT(*) AS n FROM (${firstResolved}) r
            WHERE ${inRange('resolved_at')} GROUP BY 1)
         SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
                COALESCE(reported.n, 0) AS reported, COALESCE(resolved.n, 0) AS resolved
           FROM days LEFT JOIN reported USING (day) LEFT JOIN resolved USING (day)
          ORDER BY days.day`,
        { type: QueryTypes.SELECT, replacements }
      ),
      sequelize.query(
        `SELECT category, COUNT(*) AS n FROM issues WHERE ${inRange('created_at')} GROUP BY category`,
        { type: QueryTypes.SELECT, replacements }
      ),
      // Average time to resolve for issues first resolved within the range.
      sequelize.query(
        `SELECT AVG(EXTRACT(EPOCH FROM (u.resolved_at - i.created_at))) / 3600 AS hours
           FROM issues i JOIN (${firstResolved}) u ON u.issue_id = i.id
          WHERE ${inRange('u.resolved_at')}`,
        { type: QueryTypes.SELECT, replacements }
      ),
    ]);

    const hoursOf = (rows) => {
      const value = rows[0] && rows[0].hours !== null ? Number(rows[0].hours) : null;
      return value === null ? null : Math.round(value * 10) / 10;
    };
    const byStatus = Object.fromEntries(statuses.map((status) => [status, byStatusRaw[status] || 0]));
    const byCategory = Object.fromEntries(CATEGORY_IDS.map((id) => [id, byCategoryRaw[id] || 0]));
    const rangeByCategoryRaw = Object.fromEntries(rangeCategoryRows.map((row) => [row.category, Number(row.n)]));
    const daily = series.map((row) => ({ date: row.date, reported: Number(row.reported), resolved: Number(row.resolved) }));

    return res.json({
      total,
      byStatus,
      byCategory,
      needsReview,
      overdue,
      last7Days: { reported: reportedLast7, resolved: resolvedLast7 },
      avgResolutionHours: hoursOf(avgRows),
      unresolvedByPriority: Object.fromEntries(PRIORITIES.map((p) => [p, byPriorityRaw[p] || 0])),
      assignment: {
        mine,
        unassigned,
        byAssignee: workload.map((row) => ({
          id: row.id,
          name: row.name,
          open: Number(row.open),
          inProgress: Number(row.in_progress),
        })),
      },
      range: {
        from,
        to,
        timeZone: tz,
        reported: daily.reduce((sum, day) => sum + day.reported, 0),
        resolved: daily.reduce((sum, day) => sum + day.resolved, 0),
        avgResolutionHours: hoursOf(rangeAvgRows),
        byCategory: Object.fromEntries(CATEGORY_IDS.map((id) => [id, rangeByCategoryRaw[id] || 0])),
        daily,
      },
    });
  } catch (error) {
    return next(error);
  }
};
const getIssueById = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const issue = await issueDetail(req.params.id, req.user);
    if (!issue) {
      return res.status(404).json({ message: 'Issue not found' });
    }
    return res.json(issue);
  } catch (error) {
    return next(error);
  }
};

const updateIssue = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    // Only enforce validation errors if there's no file upload.
    // When uploading a file, we skip strict field validation since
    // multipart form fields may not serialize the same way as JSON.
    if (!errors.isEmpty() && !req.file) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { id } = req.params;
    const issue = await Issue.findByPk(id);

    if (!issue) {
      return res.status(404).json({ message: 'Issue not found' });
    }

    // req.body may be undefined when the request is multipart/form-data
    // (for example when uploading a file only). Safely default to an
    // empty object so destructuring doesn't throw.
    const body = req.body || {};
    let { title, description, photo_url, latitude, longitude, status, category } = body;
    // A note for the timeline, e.g. "Crew scheduled for Monday".
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length > 1000) {
      return res.status(400).json({ message: 'Note must be 1000 characters or fewer' });
    }
    if (category !== undefined && !CATEGORY_IDS.includes(category)) {
      return res.status(400).json({ message: 'Unknown category' });
    }

    // Triage: priority, assignee (a staff member or admin; '' or null to unassign), due date ('' or null to clear).
    const triage = {};
    if (body.priority !== undefined) {
      if (!PRIORITIES.includes(body.priority)) {
        return res.status(400).json({ message: `Priority must be one of: ${PRIORITIES.join(', ')}` });
      }
      triage.priority = body.priority;
    }
    if (body.assigned_to !== undefined) {
      const assignee = body.assigned_to === '' || body.assigned_to === null ? null : String(body.assigned_to);
      if (assignee) {
        const user = await User.findByPk(assignee).catch(() => null);
        if (!user || !STAFF_ROLES.includes(user.role)) {
          return res.status(400).json({ message: 'Issues can only be assigned to staff members or admins' });
        }
      }
      triage.assigned_to = assignee;
    }
    if (body.due_date !== undefined) {
      const due = body.due_date === '' || body.due_date === null ? null : String(body.due_date);
      if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || Number.isNaN(Date.parse(due)))) {
        return res.status(400).json({ message: 'Due date must be a date (YYYY-MM-DD)' });
      }
      triage.due_date = due;
    }

    // Evidence review: false records that this person has checked it, true puts
    // the report (back) in the review queue. Form fields arrive as strings.
    if (body.needs_review !== undefined) {
      if (!['true', 'false'].includes(String(body.needs_review))) {
        return res.status(400).json({ message: 'needs_review must be true or false' });
      }
      if (String(body.needs_review) === 'false') {
        Object.assign(triage, { needs_review: false, reviewed_by: req.user.userId, reviewed_at: new Date() });
      } else {
        Object.assign(triage, {
          needs_review: true,
          reviewed_by: null,
          reviewed_at: null,
          review_reasons: [...new Set([...issue.review_reasons, REVIEW_REASONS.FLAGGED_BY_STAFF])],
        });
      }
    }

    // When status is sent as a multipart form field, it may be a string.
    // Ensure we're comparing against the correct value.
    if (typeof status === 'string') {
      status = status.trim();
    }

    // Build updates from provided fields
    const updates = {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(photo_url !== undefined && { photo_url }),
      ...(latitude !== undefined && { latitude }),
      ...(longitude !== undefined && { longitude }),
      ...(status !== undefined && { status }),
      ...(category !== undefined && { category }),
      ...triage,
    };

    // If a file was uploaded (multipart request), construct the public URL
    // and include it in the updates. This keeps the update logic compatible
    // with both JSON and multipart/form-data requests.
    if (req.file) {
      const uploadedUrl = uploadUrl(req);

      // Determine if this should be stored as a resolved photo.
      // Check: (1) if status is being set to Resolved in this request,
      // or (2) if the issue is already Resolved in the database.
      const statusToCheck = status || issue.status;
      const willBeResolved = statusToCheck === 'Resolved';

      if (willBeResolved) {
        updates.resolved_photo_url = uploadedUrl;
      } else {
        updates.photo_url = uploadedUrl;
      }
    }

    if (!Object.keys(updates).length && !note) {
      return res.status(400).json({ message: 'No updates provided' });
    }

    if (updates.status && !statuses.includes(updates.status)) {
      return res.status(400).json({ message: 'Invalid status provided' });
    }

    if (req.file && !(await storePhoto(req.file))) {
      return res.status(400).json({ message: PHOTO_NOT_PROCESSED });
    }

    const previousStatus = issue.status;

    // Record what citizens should see in the timeline. Replaced photos are kept
    // because earlier timeline entries still show them.
    const statusChanged = updates.status !== undefined && updates.status !== previousStatus;
    const addedPhoto = req.file ? updates.resolved_photo_url || updates.photo_url : null;
    // Together, so the timeline never misses a change citizens can see.
    await sequelize.transaction(async (transaction) => {
      if (Object.keys(updates).length) {
        await issue.update(updates, { transaction });
      }
      if (statusChanged || note || addedPhoto) {
        await IssueUpdate.create(
          {
            issue_id: issue.id,
            user_id: req.user.userId,
            from_status: statusChanged ? previousStatus : null,
            to_status: statusChanged ? updates.status : null,
            note: note || null,
            photo_url: addedPhoto,
          },
          { transaction }
        );
      }
    });

    return res.json(await issueDetail(issue.id, req.user));
  } catch (error) {
    return next(error);
  }
};

const deleteIssue = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { id } = req.params;
    const issue = await Issue.findByPk(id);

    if (!issue) {
      return res.status(404).json({ message: 'Issue not found' });
    }

    const timelinePhotos = (await IssueUpdate.findAll({ where: { issue_id: id }, attributes: ['photo_url'], raw: true }))
      .map((update) => update.photo_url)
      .filter(Boolean);
    await IssueUpdate.destroy({ where: { issue_id: id } });
    await issue.destroy();
    // The issue's photos are no longer reachable from anywhere; free the space.
    await deletePhotos(issue.photo_url, issue.resolved_photo_url, ...timelinePhotos).catch((error) =>
      console.warn('Could not remove photos of deleted issue:', error.message)
    );

    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getAssignees,
  createIssue,
  getIssues,
  getCategories,
  getStats,
  getIssueById,
  updateIssue,
  deleteIssue,
};
