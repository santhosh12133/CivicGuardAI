const express = require('express');
const { body, param, query } = require('express-validator');
const { CATEGORY_IDS } = require('../constants/categories');
const { CHECK_RESULTS } = require('../models/RepairCheck');
const { STATES, listChecks, countChecks, listParties, recordVisit } = require('../controllers/repairController');
const { requireAuth, authorizeRoles } = require('../middleware/authMiddleware');
const upload = require('../middleware/upload');

// Visits to finished repairs. Staff and admins only.
const router = express.Router();
router.use(requireAuth, authorizeRoles('staff', 'admin'));

router.get(
  '/',
  query('state').optional().isIn(Object.keys(STATES)).withMessage(`state must be one of: ${Object.keys(STATES).join(', ')}`),
  query('category').optional().isIn(CATEGORY_IDS).withMessage('Unknown category'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1 to 100'),
  query('offset').optional().isInt({ min: 0, max: 1_000_000 }).withMessage('offset must be 0 or more'),
  listChecks
);
router.get('/counts', countChecks);
router.get('/parties', listParties);
router.post(
  '/:id/result',
  upload.single('image'),
  param('id').isUUID().withMessage('Check id must be a valid UUID'),
  body('result').isIn(CHECK_RESULTS).withMessage(`result must be one of: ${CHECK_RESULTS.join(', ')}`),
  body('note').optional().isString().isLength({ max: 900 }).withMessage('Note must be 900 characters or fewer'),
  body('latitude').optional().isFloat({ min: -90, max: 90 }).withMessage('Latitude is invalid'),
  body('longitude').optional().isFloat({ min: -180, max: 180 }).withMessage('Longitude is invalid'),
  recordVisit
);

module.exports = router;
