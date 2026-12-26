const express = require('express');
const { body, param, query } = require('express-validator');
const { CATEGORY_IDS } = require('../constants/categories');
const { PRIORITIES } = require('../models');
const {
  createIssue,
  getIssues,
  getCounts,
  getMap,
  getNearby,
  exportIssues,
  addSupport,
  removeSupport,
  getAssignees,
  getCategories,
  getStats,
  getIssueById,
  updateIssue,
  deleteIssue,
} = require('../controllers/issueController');
const { planVisit, answerRepair, getNotice, recordNotice, comparePhotos } = require('../controllers/repairController');
const { handOver, updateHandover, confirmHandover, returnHandover } = require('../controllers/handoverController');
const { LANGUAGES } = require('../services/drafts');
const { handoverFields, answerFields } = require('./cityRoutes');
const {
  requireAuth,
  identifyUser,
  authorizeRoles,
} = require('../middleware/authMiddleware');
const upload = require('../middleware/upload');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { MAX_PAGE, SORTS } = require('../services/issueQuery');

const router = express.Router();

// Stops one account from flooding the city's queue. Per account rather than per
// address, because many honest phones share a mobile operator's address.
const reportLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: Number.parseInt(process.env.REPORTS_PER_HOUR || '', 10) || 20,
  message: 'You have sent a lot of reports in the last hour. Please try again later.',
  keyFor: (req) => req.user && req.user.userId,
});

const issueIdValidation = [
  param('id').isUUID().withMessage('Issue id must be a valid UUID'),
];

// The app allows 120 and 2000 characters. The database holds 255 for a title and an address.
const TITLE_MAX = 255;
const DESCRIPTION_MAX = 5000;
const isPhotoUrl = (field) => field.isString().isLength({ max: 255 }).isURL({ protocols: ['http', 'https'] }).withMessage('Photo URL must be valid');
const titleRule = (field) => field.isLength({ max: TITLE_MAX }).withMessage(`Title must be ${TITLE_MAX} characters or fewer`);
const descriptionRule = (field) =>
  field.isLength({ max: DESCRIPTION_MAX }).withMessage(`Description must be ${DESCRIPTION_MAX} characters or fewer`);

const createIssueValidation = [
  titleRule(body('title').isString().withMessage('Title is required').trim().notEmpty().withMessage('Title is required')),
  descriptionRule(body('description').isString().withMessage('Description is required').trim().notEmpty().withMessage('Description is required')),
  isPhotoUrl(body('photo_url').optional({ nullable: true, checkFalsy: true })),
  body('latitude')
    .isFloat({ min: -90, max: 90 })
    .withMessage('Latitude is invalid'),
  body('longitude')
    .isFloat({ min: -180, max: 180 })
    .withMessage('Longitude is invalid'),
  // New reports always start Open. Moving an issue to In Progress or Resolved
  // is a staff/admin action through PUT /api/issues/:id.
  body('status')
    .optional()
    .equals('Open')
    .withMessage('New issues always start as Open'),
  body('category')
    .optional()
    .isIn(CATEGORY_IDS)
    .withMessage('Unknown category'),
  body('client_ref').optional().isUUID().withMessage('client_ref must be a UUID'),
];

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const listValidation = [
  query('status').optional().isIn(['Open', 'In Progress', 'Resolved']).withMessage('Unknown status'),
  query('category').optional().isIn(CATEGORY_IDS).withMessage('Unknown category'),
  query('mine').optional().isIn(['true', 'false']),
  query('needs_review').optional().isIn(['true', 'false']),
  // Staff only (checked in the controller): me, none, or a user id.
  query('assigned_to')
    .optional()
    .custom((value) => value === 'me' || value === 'none' || UUID.test(value))
    .withMessage('assigned_to must be me, none or a user id'),
  query('priority').optional().isIn(PRIORITIES).withMessage(`Priority must be one of: ${PRIORITIES.join(', ')}`),
  query('overdue').optional().isIn(['true', 'false']),
  query('unresolved').optional().isIn(['true', 'false']),
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search for up to 100 characters'),
  query('sort').optional().isIn(Object.keys(SORTS)).withMessage(`sort must be one of: ${Object.keys(SORTS).join(', ')}`),
  query('limit').optional().isInt({ min: 1, max: MAX_PAGE }).withMessage(`limit must be 1 to ${MAX_PAGE}`),
  query('offset').optional().isInt({ min: 0, max: 1_000_000 }).withMessage('offset must be 0 or more'),
];

const nearbyValidation = [
  query('latitude').isFloat({ min: -90, max: 90 }).withMessage('Latitude is invalid'),
  query('longitude').isFloat({ min: -180, max: 180 }).withMessage('Longitude is invalid'),
  query('radius').optional().isInt({ min: 10, max: 1000 }).withMessage('radius must be 10 to 1000 metres'),
  query('category').optional().isIn(CATEGORY_IDS).withMessage('Unknown category'),
];

const updateIssueValidation = [
  titleRule(body('title').optional().isString().withMessage('Title must be text').trim().notEmpty().withMessage('Title cannot be empty')),
  descriptionRule(body('description').optional().isString().withMessage('Description must be text').trim().notEmpty().withMessage('Description cannot be empty')),
  isPhotoUrl(body('photo_url').optional()),
  body('latitude')
    .optional()
    .isFloat({ min: -90, max: 90 })
    .withMessage('Latitude is invalid'),
  body('longitude')
    .optional()
    .isFloat({ min: -180, max: 180 })
    .withMessage('Longitude is invalid'),
  body('status')
    .optional()
    .isIn(['Open', 'In Progress', 'Resolved'])
    .withMessage('Status must be Open, In Progress, or Resolved'),
  body('category')
    .optional()
    .isIn(CATEGORY_IDS)
    .withMessage('Unknown category'),
  body('note')
    .optional()
    .isString()
    .isLength({ max: 1000 })
    .withMessage('Note must be 1000 characters or fewer'),
  // priority, assigned_to, due_date and the responsible party are validated in the controller (they accept '' / null to clear).
];

router.post(
  '/',
  requireAuth,
  reportLimiter,
  upload.single('image'),
  createIssueValidation,
  createIssue
);
router.get('/', identifyUser, listValidation, getIssues);
router.get('/counts', identifyUser, listValidation, getCounts);
router.get('/map', identifyUser, listValidation, getMap);
router.get('/nearby', identifyUser, nearbyValidation, getNearby);
router.get('/export.csv', requireAuth, authorizeRoles('staff', 'admin'), listValidation, exportIssues);
router.get('/categories', getCategories);
router.get('/assignees', requireAuth, authorizeRoles('staff', 'admin'), getAssignees);
router.get('/stats', requireAuth, authorizeRoles('staff', 'admin'), getStats);
router.get('/:id', identifyUser, issueIdValidation, getIssueById);
router.post('/:id/support', requireAuth, issueIdValidation, addSupport);
router.delete('/:id/support', requireAuth, issueIdValidation, removeSupport);
router.post(
  '/:id/repair-answer',
  requireAuth,
  issueIdValidation,
  body('fixed').isBoolean({ strict: true }).withMessage('fixed must be true or false'),
  answerRepair
);
router.post(
  '/:id/repair-checks',
  requireAuth,
  authorizeRoles('staff', 'admin'),
  issueIdValidation,
  body('due_on').isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('due_on must be a date (YYYY-MM-DD)'),
  body('reason').optional({ nullable: true }).isString().isLength({ max: 200 }).withMessage('Reason must be 200 characters or fewer'),
  planVisit
);
router.get(
  '/:id/notice',
  requireAuth,
  authorizeRoles('staff', 'admin'),
  issueIdValidation,
  query('lang').optional().isIn(LANGUAGES).withMessage(`lang must be one of: ${LANGUAGES.join(', ')}`),
  getNotice
);
router.post(
  '/:id/notice',
  requireAuth,
  authorizeRoles('staff', 'admin'),
  issueIdValidation,
  body('kind').isIn(['contractor', 'agency', 'city']).withMessage('Unknown kind of notice'),
  body('to').isString().trim().isLength({ min: 1, max: 120 }).withMessage('Say who it was sent to (up to 120 characters)'),
  body('text').isString().trim().isLength({ min: 1, max: 5000 }).withMessage('The notice must have 1 to 5000 characters'),
  body('decision').optional().isIn(['approved', 'rejected']).withMessage('decision must be approved or rejected'),
  body('reason').optional({ nullable: true }).isString().isLength({ max: 500 }).withMessage('The reason must be 500 characters or fewer'),
  recordNotice
);

// Issues that another agency has to repair.
const staffOnly = [requireAuth, authorizeRoles('staff', 'admin')];
router.post('/:id/handover', ...staffOnly, issueIdValidation, ...handoverFields, handOver);
router.put('/:id/handover', ...staffOnly, issueIdValidation, ...answerFields, updateHandover);
router.post('/:id/handover/confirm', ...staffOnly, upload.single('image'), issueIdValidation, ...answerFields, confirmHandover);
router.post('/:id/handover/return', ...staffOnly, issueIdValidation, ...answerFields, returnHandover);
router.post(
  '/compare-photos',
  ...staffOnly,
  body(['older', 'newer']).isString().isLength({ min: 1, max: 500 }).withMessage('older and newer must be photo addresses'),
  comparePhotos
);
router.put(
  '/:id',
  requireAuth,
  authorizeRoles('staff', 'admin'),
  upload.single('image'),
  issueIdValidation,
  updateIssueValidation,
  updateIssue
);
router.delete(
  '/:id',
  requireAuth,
  authorizeRoles('admin'),
  issueIdValidation,
  deleteIssue
);

module.exports = router;
