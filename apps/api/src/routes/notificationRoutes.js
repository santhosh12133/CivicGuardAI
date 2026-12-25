const express = require('express');
const { body, query } = require('express-validator');
const { requireAuth } = require('../middleware/authMiddleware');
const { getNotifications, getUnread, markRead } = require('../controllers/notificationController');

const router = express.Router();
router.use(requireAuth);

router.get(
  '/',
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1 to 100'),
  query('offset').optional().isInt({ min: 0, max: 100_000 }).withMessage('offset must be 0 or more'),
  getNotifications
);
router.get('/unread', getUnread);
router.post(
  '/read',
  body('ids').optional().isArray({ min: 1, max: 100 }).withMessage('ids must be a list of up to 100 ids'),
  body('ids.*').isUUID().withMessage('Each id must be a valid UUID'),
  markRead
);

module.exports = router;
