const { validationResult } = require('express-validator');
const { Op, fn, col, QueryTypes, UniqueConstraintError } = require('sequelize');
const { Handover, Issue, IssueUpdate, IssueSupport, RepairCheck, User, sequelize, statuses, PRIORITIES } = require('../models');
const { CATEGORIES, CATEGORY_IDS, DEFAULT_CATEGORY } = require('../constants/categories');
const {
  STAFF_ROLES,
  isStaff,
  reporterInclude,
  staffListIncludes,
  serializeIssue,
} = require('../utils/serializeIssue');
const { reverseGeocode } = require('../utils/geocoding');
const { toCsvRow, CSV_BOM } = require('../utils/csv');
const { deleteUnusedPhotos } = require('../services/photoUses');
const { withUpload } = require('../middleware/upload');
const { PHOTO_NOT_PROCESSED, storeUpload } = require('../services/uploads');
const { issueDetail, supportedAmong } = require('../services/issueDetail');
const { REVIEW_REASONS, checkPhoto } = require('../services/evidence');
const { hasSimilarPhoto, findNearby } = require('../services/duplicates');
const { MAX_UNPAGED, buildWhere, orderFor, overdueWhere } = require('../services/issueQuery');
const { notifyFollowers, notifyAssignee } = require('../services/notifications');
const { urgencyLater } = require('../services/urgency');
const { Refusal } = require('../utils/requests');
const repairs = require('../services/repairs');
const audit = require('../services/audit');

const isValidTimeZone = (tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
const isoDate = (date) => date.toISOString().slice(0, 10);

const createIssue = withUpload(async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ errors: errors.array() });
    }

    const { title, description } = req.body;
    const category = req.body.category || DEFAULT_CATEGORY;

    // A report the phone already sent, but whose reply it never got.
    const clientRef = req.body.client_ref || null;
    const earlier = () => Issue.findOne({ where: { user_id: req.user.userId, client_ref: clientRef }, attributes: ['id'] });
    const alreadySent = clientRef && (await earlier());
    if (alreadySent) return res.json(await issueDetail(alreadySent.id, req.user));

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

      const stored = await storeUpload(req, { hash: true });
      if (!stored) return res.status(400).json({ message: PHOTO_NOT_PROCESSED });
      photoUrl = stored.url;
      phash = stored.phash;

      // A repeated photo is flagged, never blocked: two people may photograph
      // the same pothole.
      if (!phash) reasons.push(REVIEW_REASONS.DUPLICATE_CHECK_FAILED);
      else if (await hasSimilarPhoto(phash)) reasons.push(REVIEW_REASONS.SIMILAR_PHOTO);
    } else if (req.body.photo_url) {
      // Older clients may send a link; there is no metadata to check.
      photoUrl = req.body.photo_url;
      reasons.push(REVIEW_REASONS.REMOTE_PHOTO);
    } else {
      reasons.push(REVIEW_REASONS.NO_PHOTO);
    }

    // Last, because it calls an outside service that can take seconds: a
    // rejected photo gets its answer without waiting for an address.
    const address = await reverseGeocode(latitude, longitude);

    let issue;
    try {
      issue = await sequelize.transaction(async (transaction) => {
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
            client_ref: clientRef,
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
    } catch (error) {
      // The phone sent the same report twice at once; the other one won.
      if (clientRef && error instanceof UniqueConstraintError) {
        return res.json(await issueDetail((await earlier()).id, req.user));
      }
      throw error;
    }
    req.photoInUse = true;
    await urgencyLater(issue.id);

    return res.status(201).json(await issueDetail(issue.id, req.user));
  } catch (error) {
    return next(error);
  }
});

// Checks the query, then its conditions. Answers the request itself and
// returns null when something is wrong.
const listConditions = (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ errors: errors.array() });
    return null;
  }
  const conditions = buildWhere(req.query, req.user);
  if (conditions.status) {
    res.status(conditions.status).json({ message: conditions.message });
    return null;
  }
  return conditions.where;
};

// GET /api/issues?status=Open&category=pothole&mine=true&q=signal&sort=newest&limit=20&offset=40
// With `limit`, X-Total-Count says how many match in all.
const getIssues = async (req, res, next) => {
  try {
    const where = listConditions(req, res);
    if (!where) return undefined;

    const paged = req.query.limit !== undefined;
    const issues = await Issue.findAll({
      where,
      include: isStaff(req.user) ? staffListIncludes : [],
      order: orderFor(req.query.sort),
      limit: paged ? Number(req.query.limit) : MAX_UNPAGED,
      offset: Number(req.query.offset || 0),
    });
    if (paged) res.set('X-Total-Count', String(await countMatching(where, req.user)));
    const supported = req.user ? await supportedAmong(issues, req.user) : undefined;
    return res.json(issues.map((issue) => serializeIssue(issue, req.user, supported)));
  } catch (error) {
    return next(error);
  }
};

// A staff search also looks at the reporter's name, so it needs that table.
const countMatching = (where, viewer) =>
  Issue.count({ where, include: isStaff(viewer) ? [{ ...reporterInclude, attributes: [] }] : [] });

// GET /api/issues/counts?mine=true&category=pothole: totals for the filter buttons.
const getCounts = async (req, res, next) => {
  try {
    const where = listConditions(req, res);
    if (!where) return undefined;
    const rows = await Issue.findAll({
      where,
      include: isStaff(req.user) ? [{ ...reporterInclude, attributes: [] }] : [],
      attributes: ['status', [fn('COUNT', col('Issue.id')), 'count']],
      group: ['Issue.status'],
      raw: true,
    });
    const byStatus = Object.fromEntries(statuses.map((status) => [status, 0]));
    for (const row of rows) byStatus[row.status] = Number(row.count);
    return res.json({ total: Object.values(byStatus).reduce((sum, count) => sum + count, 0), byStatus });
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues/map: just enough of each issue to draw a dot, newest first.
const MAX_ON_MAP = 5000;
const getMap = async (req, res, next) => {
  try {
    const where = listConditions(req, res);
    if (!where) return undefined;
    const staff = isStaff(req.user);
    const issues = await Issue.findAll({
      where,
      include: staff ? [{ ...reporterInclude, attributes: [] }] : [],
      attributes: ['id', 'title', 'status', 'category', 'latitude', 'longitude', 'address', ...(staff ? ['priority'] : [])],
      order: orderFor('newest'),
      limit: MAX_ON_MAP,
      raw: true,
    });
    res.set('X-Total-Count', String(await countMatching(where, req.user)));
    return res.json(issues.map((issue) => ({ ...issue, latitude: Number(issue.latitude), longitude: Number(issue.longitude) })));
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues/nearby?latitude&longitude&radius&category: "is it one of these?"
const getNearby = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    const found = await findNearby({
      latitude: Number(req.query.latitude),
      longitude: Number(req.query.longitude),
      radius: Number(req.query.radius || 100),
      category: req.query.category,
    });
    const supported = req.user ? await supportedAmong(found.map(({ issue }) => issue), req.user) : undefined;
    return res.json(
      found.map(({ issue, distance }) => ({ ...serializeIssue(issue, req.user, supported), distance_m: distance }))
    );
  } catch (error) {
    return next(error);
  }
};

// GET /api/issues/export.csv: the filtered list as a spreadsheet (staff).
const CSV_COLUMNS = [
  ['Report ID', (issue) => issue.id],
  ['Title', (issue) => issue.title],
  ['Description', (issue) => issue.description],
  ['Category', (issue) => CATEGORIES.find((category) => category.id === issue.category)?.label || issue.category],
  ['Status', (issue) => issue.status],
  ['Priority', (issue) => issue.priority],
  ['Assigned to', (issue) => issue.assignee?.name],
  ['Due date', (issue) => issue.due_date],
  ['Needs review', (issue) => (issue.needs_review ? 'Yes' : 'No')],
  ['Supporters', (issue) => issue.support_count],
  ['Address', (issue) => issue.address],
  ['Latitude', (issue) => Number(issue.latitude)],
  ['Longitude', (issue) => Number(issue.longitude)],
  ['Reported (UTC)', (issue) => issue.created_at.toISOString()],
  ['Resolved (UTC)', (issue) => issue.resolved_at?.toISOString()],
  ['Responsible', (issue) => issue.responsible_name || issue.responsible_type],
  ['Liable until', (issue) => issue.liable_until],
];
const EXPORT_BATCH = 500;
const exportIssues = async (req, res, next) => {
  try {
    const where = listConditions(req, res);
    if (!where) return undefined;
    const total = await countMatching(where, req.user);
    // Before anything is sent: an export that can't be recorded doesn't happen.
    const { assigned_to, category, mine, needs_review, overdue, priority, q, status, unresolved } = req.query;
    await audit.record(audit.ACTIONS.ISSUES_EXPORTED, {
      actorId: req.user.userId,
      details: { rows: total, filters: { assigned_to, category, mine, needs_review, overdue, priority, q, status, unresolved } },
    });

    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="civicfix-issues-${isoDate(new Date())}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.write(CSV_BOM + toCsvRow(CSV_COLUMNS.map(([name]) => name)));

    // Page by (created_at, id) rather than offset: rows added or resolved during
    // a long export can't shift the pages.
    let last = null;
    for (;;) {
      const after = last && {
        [Op.or]: [
          { created_at: { [Op.lt]: last.created_at } },
          { created_at: last.created_at, id: { [Op.lt]: last.id } },
        ],
      };
      const issues = await Issue.findAll({
        where: after ? { [Op.and]: [where, after] } : where,
        include: staffListIncludes,
        order: orderFor('newest'),
        limit: EXPORT_BATCH,
      });
      if (!issues.length) break;
      const text = issues.map((issue) => toCsvRow(CSV_COLUMNS.map(([, value]) => value(issue)))).join('');
      // Wait for a slow connection instead of piling the file up in memory.
      if (!res.write(text)) await new Promise((resolve) => { res.once('drain', resolve); res.once('close', resolve); });
      if (res.destroyed || issues.length < EXPORT_BATCH) break;
      last = issues[issues.length - 1];
    }
    return res.end();
  } catch (error) {
    return next(error);
  }
};

// POST and DELETE /api/issues/:id/support: "I see this too", or not any more.
const setSupport = (wanted) => async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    const issue = await Issue.findByPk(req.params.id, { attributes: ['id', 'user_id', 'status'] });
    if (!issue) return res.status(404).json({ message: 'Issue not found' });
    const mine = { issue_id: issue.id, user_id: req.user.userId };
    if (wanted && issue.user_id === req.user.userId) {
      return res.status(400).json({ message: 'This is your own report.' });
    }
    if (wanted && issue.status === 'Resolved') {
      return res.status(409).json({ message: 'This report is already resolved. If the problem is back, please report it again.' });
    }

    const supportCount = await sequelize.transaction(async (transaction) => {
      // One change at a time per issue, so that the count is always right.
      await Issue.findByPk(issue.id, { attributes: ['id'], transaction, lock: transaction.LOCK.UPDATE });
      if (wanted) await IssueSupport.findOrCreate({ where: mine, transaction });
      else await IssueSupport.destroy({ where: mine, transaction });
      const count = await IssueSupport.count({ where: { issue_id: issue.id }, transaction });
      await Issue.update({ support_count: count }, { where: { id: issue.id }, transaction });
      return count;
    });
    await urgencyLater(req.params.id);
    return res.json({ support_count: supportCount, supported_by_me: wanted });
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
      mine, unassigned, workload, series, rangeCategoryRows, rangeAvgRows, repairStats,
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
      repairs.repairStats({ inRange, replacements }),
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
      repairs: repairStats,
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

const updateIssue = withUpload(async (req, res, next) => {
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
    // Who has to act if the repair fails, and until when a contractor is liable.
    if (body.responsible_type !== undefined) {
      const type = body.responsible_type || null;
      if (type && !repairs.RESPONSIBLE_TYPES.includes(type)) {
        return res.status(400).json({ message: `Responsible must be one of: ${repairs.RESPONSIBLE_TYPES.join(', ')}` });
      }
      triage.responsible_type = type;
    }
    if (body.responsible_name !== undefined) {
      const name = String(body.responsible_name || '').trim().replace(/\s+/g, ' ');
      if (name.length > 120) return res.status(400).json({ message: 'The name must be 120 characters or fewer' });
      triage.responsible_name = name || null;
    }
    if (body.liable_until !== undefined) {
      const until = body.liable_until ? String(body.liable_until) : null;
      if (until && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)))) {
        return res.status(400).json({ message: 'Liable until must be a date (YYYY-MM-DD)' });
      }
      triage.liable_until = until;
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

    if (updates.status && !statuses.includes(updates.status)) {
      return res.status(400).json({ message: 'Invalid status provided' });
    }

    let addedPhoto = null;
    if (req.file) {
      const stored = await storeUpload(req);
      if (!stored) return res.status(400).json({ message: PHOTO_NOT_PROCESSED });
      addedPhoto = stored.url;
      // The resolution photo if the issue is, or now becomes, Resolved.
      if ((status || issue.status) === 'Resolved') updates.resolved_photo_url = addedPhoto;
      else updates.photo_url = addedPhoto;
    }

    if (!Object.keys(updates).length && !note) {
      return res.status(400).json({ message: 'No updates provided' });
    }

    // Together, so neither the timeline, the people following the issue nor the
    // audit log can miss a change.
    await sequelize.transaction(async (transaction) => {
      // Two people may save at once: compare with what is stored by now.
      await issue.reload({ transaction, lock: transaction.LOCK.UPDATE });
      const previousStatus = issue.status;
      // Record what citizens should see in the timeline. Replaced photos are kept
      // because earlier timeline entries still show them.
      const statusChanged = updates.status !== undefined && updates.status !== previousStatus;
      if (statusChanged && updates.status === 'Resolved') {
        const handover = await Handover.findOne({ where: { issue_id: issue.id, outcome: null }, transaction });
        if (handover) {
          throw new Refusal(409, `${handover.agency} has this issue. Record their confirmation with a photo, or that they sent it back.`);
        }
      }
      const triageBefore = Object.fromEntries(Object.keys(triage).map((field) => [field, issue[field]]));
      if (statusChanged && updates.status === 'Resolved') updates.resolved_at = new Date();
      if (statusChanged && previousStatus === 'Resolved') {
        // The photo showed a repair that is no longer valid. It stays in the timeline.
        Object.assign(updates, { resolved_at: null, resolved_photo_url: null });
      }
      if (Object.keys(updates).length) {
        await issue.update(updates, { transaction });
      }
      if (statusChanged && issue.status === 'Resolved') await repairs.startWatching(issue, { transaction });
      else if (statusChanged && previousStatus === 'Resolved') await repairs.stopWatching(issue, { transaction });
      else if (['responsible_type', 'responsible_name', 'liable_until'].some((field) => field in triage)) {
        await repairs.planLiabilityCheck(issue, { transaction });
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
        await notifyFollowers(issue, {
          actorId: req.user.userId,
          status: statusChanged ? updates.status : null,
          note,
          photo: addedPhoto,
          transaction,
        });
      }
      if (triage.assigned_to && triage.assigned_to !== triageBefore.assigned_to) {
        await notifyAssignee(issue, { actorId: req.user.userId, assigneeId: triage.assigned_to, transaction });
      }
      await recordTriage(issue, { before: triageBefore, after: triage, actorId: req.user.userId, transaction });
    });
    req.photoInUse = true;
    await urgencyLater(issue.id);

    return res.json(await issueDetail(issue.id, req.user));
  } catch (error) {
    if (error instanceof Refusal) return res.status(error.refusal).json({ message: error.message });
    return next(error);
  }
});

// Priority, assignment, due date and evidence reviews are not on the public
// timeline, so the audit log is where they are recorded.
const recordTriage = async (issue, { before, after, actorId, transaction }) => {
  const target = { type: 'issue', id: issue.id, label: issue.title };
  if (after.needs_review !== undefined) {
    await audit.record(audit.ACTIONS.ISSUE_REVIEWED, {
      actorId, target, transaction, details: { needs_review: after.needs_review },
    });
  }
  const changes = {};
  for (const field of ['priority', 'assigned_to', 'due_date', 'responsible_type', 'responsible_name', 'liable_until']) {
    if (after[field] !== undefined && after[field] !== before[field]) changes[field] = { from: before[field], to: after[field] };
  }
  if (Object.keys(changes).length) {
    await audit.record(audit.ACTIONS.ISSUE_TRIAGED, { actorId, target, transaction, details: changes });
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

    const photos = [issue.photo_url, issue.resolved_photo_url];
    for (const model of [IssueUpdate, RepairCheck, Handover]) {
      photos.push(...(await model.findAll({ where: { issue_id: id }, attributes: ['photo_url'], raw: true })).map((row) => row.photo_url));
    }
    await sequelize.transaction(async (transaction) => {
      await IssueUpdate.destroy({ where: { issue_id: id }, transaction });
      await issue.destroy({ transaction });
      await audit.record(audit.ACTIONS.ISSUE_DELETED, {
        actorId: req.user.userId,
        target: { type: 'issue', id, label: issue.title },
        details: { status: issue.status, category: issue.category, reported_at: issue.created_at },
        transaction,
      });
    });
    await deleteUnusedPhotos(photos).catch((error) =>
      console.warn('Could not remove photos of deleted issue:', error.message)
    );

    return res.status(204).send();
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getCounts,
  getMap,
  getNearby,
  exportIssues,
  addSupport: setSupport(true),
  removeSupport: setSupport(false),
  getAssignees,
  createIssue,
  getIssues,
  getCategories,
  getStats,
  getIssueById,
  updateIssue,
  deleteIssue,
};
