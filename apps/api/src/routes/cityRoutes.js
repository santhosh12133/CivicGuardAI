const os = require('os');
const express = require('express');
const multer = require('multer');
const { body, param, query } = require('express-validator');
const { CATEGORY_IDS } = require('../constants/categories');
const { IMPORT_KINDS } = require('../models/CityImport');
const { PLACE_KINDS } = require('../models/CityData');
const { CHECK_REASONS } = require('../models/CityRecord');
const { VISIT_RESULTS } = require('../models/SiteVisit');
const { MAX_RULES_CHARS } = require('../services/noteReader');
const { LANGUAGES } = require('../services/drafts');
const city = require('../controllers/cityController');
const { requireAuth, authorizeRoles } = require('../middleware/authMiddleware');
const upload = require('../middleware/upload');
const { invalid } = require('../utils/requests');

// The city's own files and what follows from them. Staff and admins only;
// files, rules and learning are for admins.
const router = express.Router();
router.use(requireAuth, authorizeRoles('staff', 'admin'));
const adminOnly = authorizeRoles('admin');

const MAX_FILE_MB = 400;
const cityFile = multer({ dest: os.tmpdir(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1, fields: 5 } }).single('file');
const takeFile = (req, res, next) =>
  cityFile(req, res, (error) => {
    if (!error) return next();
    if (!(error instanceof multer.MulterError)) return next(error);
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({ message: tooLarge ? `The file must be ${MAX_FILE_MB} MB or smaller. You can also send it as .csv.gz.` : error.message });
  });
// Before the file is taken in.
const checked = (req, res, next) => (invalid(req, res) ? undefined : next());

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const visitFields = [
  body('result').isIn(VISIT_RESULTS).withMessage(`result must be one of: ${VISIT_RESULTS.join(', ')}`),
  body('note').optional().isString().isLength({ max: 900 }).withMessage('Note must be 900 characters or fewer'),
  body('photo_no').optional().isString().isLength({ max: 40 }).withMessage('The photo number must be 40 characters or fewer'),
  body('latitude').optional({ values: 'falsy' }).isFloat({ min: -90, max: 90 }).withMessage('Latitude is invalid'),
  body('longitude').optional({ values: 'falsy' }).isFloat({ min: -180, max: 180 }).withMessage('Longitude is invalid'),
  body('client_ref').optional().isUUID().withMessage('client_ref must be a UUID'),
];
// The same for an issue (routes/issueRoutes.js) and for a complaint from the city's files.
const text = (field, max) => body(field).optional({ nullable: true }).isString().isLength({ max }).withMessage(`${field} must be ${max} characters or fewer`);
const answerFields = [text('reference', 80), text('note', 500)];
const handoverFields = [
  body('agency').isString().trim().isLength({ min: 2, max: 120 }).withMessage('Name the agency (2 to 120 characters)'),
  ...answerFields,
  body('sent_on').optional({ nullable: true }).isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('sent_on must be a date (YYYY-MM-DD)'),
];
const page = [
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1 to 100'),
  query('offset').optional().isInt({ min: 0, max: 1_000_000 }).withMessage('offset must be 0 or more'),
];
const category = query('category').optional().isIn(CATEGORY_IDS).withMessage('Unknown category');

router.get('/summary', city.summary);

router.post(
  '/imports',
  adminOnly,
  query('kind').isIn(IMPORT_KINDS).withMessage(`kind must be one of: ${IMPORT_KINDS.join(', ')}`),
  query('place_kind').optional().isIn(PLACE_KINDS).withMessage(`place_kind must be one of: ${PLACE_KINDS.join(', ')}`),
  checked,
  takeFile,
  city.startImport
);
router.get('/imports', city.listImports);
router.get('/imports/:id', param('id').isUUID(), city.getImport);
router.delete('/imports/:id', adminOnly, param('id').isUUID(), city.removeImport);
router.get('/imports/:id/refused.csv', param('id').isUUID(), city.refusedRows);

const filters = [
  query('list').optional().isIn(['waiting', 'agency', 'handled', 'all']).withMessage('list must be waiting, agency, handled or all'),
  query('reason').optional().isIn(CHECK_REASONS).withMessage(`reason must be one of: ${CHECK_REASONS.join(', ')}`),
  category,
  query('ward').optional().isString().isLength({ max: 120 }),
  query('q').optional().isString().isLength({ max: 100 }).withMessage('Search for up to 100 characters'),
];
router.get('/records', ...filters, ...page, city.listRecords);
router.get('/records.csv', ...filters, city.exportRecords);
const recordId = param('id').isInt({ min: 1, max: 2_147_483_647 }).withMessage('Not a complaint of this list');
router.get('/records/:id', recordId, city.getRecord);
router.post(
  '/records/:id/decision',
  recordId,
  body('decision').isIn(['approved', 'rejected']).withMessage('decision must be approved or rejected'),
  body('reason').optional().isString().isLength({ max: 500 }).withMessage('The reason must be 500 characters or fewer'),
  body('text').optional().isString().isLength({ max: 5000 }).withMessage('The message must be 5000 characters or fewer'),
  body('lang').optional().isIn(LANGUAGES),
  city.decide
);
router.post('/records/:id/visits', upload.single('image'), recordId, ...visitFields, city.visitRecord);

router.get('/records/:id/place', recordId, city.getPlace);
router.post('/records/:id/handover', recordId, ...handoverFields, city.handOverRecord);
router.put('/records/:id/handover', recordId, ...answerFields, city.updateRecordHandover);
router.post('/records/:id/handover/confirm', upload.single('image'), recordId, ...answerFields, city.confirmRecordHandover);
router.post('/records/:id/handover/return', recordId, ...answerFields, city.returnRecordHandover);

router.get('/note-rules', city.getRules);
router.put('/note-rules', adminOnly, body('text').isString().isLength({ max: MAX_RULES_CHARS }).withMessage('The rules are too long'), city.saveRules);
router.post(
  '/note-rules/try',
  body('note').isString().isLength({ max: 4000 }).withMessage('The note must be 4000 characters or fewer'),
  body('rules').optional().isString().isLength({ max: MAX_RULES_CHARS }),
  city.tryNote
);

router.get('/rain', city.listRain);
router.post(
  '/rain',
  body('day').custom(isDay).withMessage('day must be a date (YYYY-MM-DD)'),
  body('mm').isFloat({ min: 0, max: 1000 }).withMessage('mm must be a number from 0 to 1000'),
  city.addRain
);
router.get('/wards', category, city.getWards);
router.get('/contractors', city.getContractors);
router.get(
  '/works',
  query('latitude').isFloat({ min: -90, max: 90 }), query('longitude').isFloat({ min: -180, max: 180 }), category,
  city.getWorks
);
router.get('/risk', city.getRisk);
router.post('/risk/learn', adminOnly, city.learnRisk);
router.get('/restore-tests', city.listRestoreTests);

module.exports = { router, visitFields, handoverFields, answerFields };
