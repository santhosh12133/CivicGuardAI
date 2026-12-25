const express = require('express');
const { query, validationResult } = require('express-validator');
const { AuditEntry } = require('../models');
const { ACTIONS } = require('../services/audit');
const { requireAuth, authorizeRoles } = require('../middleware/authMiddleware');

const router = express.Router();

// GET /api/audit?limit=50&offset=0&action=issue.deleted (admins only), newest first
router.get(
  '/',
  requireAuth,
  authorizeRoles('admin'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be 1 to 100'),
  query('offset').optional().isInt({ min: 0, max: 1_000_000 }).withMessage('offset must be 0 or more'),
  query('action').optional().isIn(Object.values(ACTIONS)).withMessage('Unknown action'),
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
      const { rows, count } = await AuditEntry.findAndCountAll({
        where: req.query.action ? { action: req.query.action } : {},
        order: [['created_at', 'DESC'], ['id', 'DESC']],
        limit: Number(req.query.limit || 50),
        offset: Number(req.query.offset || 0),
      });
      res.set('X-Total-Count', String(count));
      return res.json(
        rows.map((row) => ({
          id: row.id,
          action: row.action,
          actor: row.actor_name ? { id: row.actor_id, name: row.actor_name } : null,
          target: row.target_type ? { type: row.target_type, id: row.target_id, label: row.target_label } : null,
          details: row.details,
          created_at: row.created_at,
        }))
      );
    } catch (error) {
      return next(error);
    }
  }
);

module.exports = router;
