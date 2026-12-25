const express = require('express');
const { body, param } = require('express-validator');
const { CATEGORY_IDS } = require('../constants/categories');
const trials = require('../controllers/trialController');
const { visitFields } = require('./cityRoutes');
const { requireAuth, authorizeRoles } = require('../middleware/authMiddleware');
const upload = require('../middleware/upload');

// Ward trials. Staff see and fill them in; admins start and finish them.
const router = express.Router();
router.use(requireAuth, authorizeRoles('staff', 'admin'));
const adminOnly = authorizeRoles('admin');
const id = param('id').isUUID().withMessage('Trial id must be a valid UUID');
const day = body('day').isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('day must be a date (YYYY-MM-DD)');
const short = (field) => body(field).optional({ nullable: true }).isString().isLength({ max: 500 }).withMessage(`${field} must be 500 characters or fewer`);

router.get('/', trials.listTrials);
router.post(
  '/',
  adminOnly,
  body('name').isString().trim().isLength({ min: 3, max: 120 }).withMessage('Give the trial a name of 3 to 120 characters'),
  body('wards').optional().isArray({ max: 200 }).withMessage('wards must be a list'),
  body('wards.*').isString().isLength({ min: 1, max: 120 }),
  body('category').optional({ nullable: true }).isIn(CATEGORY_IDS).withMessage('Unknown category'),
  body('starts_on').optional().isDate({ format: 'YYYY-MM-DD', strictMode: true }).withMessage('starts_on must be a date (YYYY-MM-DD)'),
  body('working_days').optional().isInt({ min: 1, max: 60 }).withMessage('working_days must be 1 to 60').toInt(),
  body('ranked_sites').optional().isInt({ min: 1, max: 300 }).withMessage('ranked_sites must be 1 to 300').toInt(),
  body('random_sites').optional().isInt({ min: 1, max: 300 }).withMessage('random_sites must be 1 to 300').toInt(),
  body('second_sites').optional().isInt({ min: 0, max: 100 }).withMessage('second_sites must be 0 to 100').toInt(),
  body('engineer_id').optional({ nullable: true }).isUUID().withMessage('engineer_id must be a user id'),
  body('second_engineer_id').optional({ nullable: true }).isUUID().withMessage('second_engineer_id must be a user id'),
  trials.createTrial
);
router.get('/:id', id, trials.getTrial);
router.post('/:id/sites/:number/visits', upload.single('image'), id, param('number').isInt({ min: 1, max: 1000 }), ...visitFields, trials.visitSite);
router.put('/:id/days', id, day, body('used').isBoolean({ strict: true }).withMessage('used must be true or false'), short('note'), trials.writeDay);
router.post('/:id/faults', id, day, body('what').isString().trim().isLength({ min: 3, max: 500 }).withMessage('Say what happened (3 to 500 characters)'), short('fixed'), trials.writeFault);
router.put('/:id/faults/:faultId', id, param('faultId').isInt({ min: 1, max: 2_147_483_647 }), short('fixed'), trials.updateFault);
router.post('/:id/finish', adminOnly, id, short('reason'), trials.finishTrial);

module.exports = router;
