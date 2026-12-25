const express = require('express');
const account = require('../controllers/accountController');
const { requireAuth } = require('../middleware/authMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

// These check a password or a code, or read a lot at once.
const limiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number.parseInt(process.env.AUTH_RATE_LIMIT_MAX || '', 10) || 30,
  message: 'Too many requests. Please wait a minute.',
});

router.get('/export', limiter, requireAuth, account.exportMyData);
router.post('/export-link', limiter, requireAuth, account.createExportLink);
router.get('/export/:code', limiter, account.downloadExport);
router.delete('/', limiter, requireAuth, account.deleteAccount);

module.exports = router;
