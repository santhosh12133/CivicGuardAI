const crypto = require('crypto');
const { Op } = require('sequelize');
const { OtpCode, sequelize } = require('../models');

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const MAX_ATTEMPTS = 5;

const POLICIES = {
  // 6-digit code by SMS to sign in with a phone number.
  phone_login: { ttlMs: 10 * 60 * 1000, cooldownMs: 60 * 1000, perHour: 5, numeric: true },
  // 6-digit code by email to reset a password.
  password_reset: { ttlMs: 15 * 60 * 1000, cooldownMs: 60 * 1000, perHour: 5, numeric: true },
  // Hand-over after "Sign in with Google": long random code, used once, quickly.
  google_login: { ttlMs: 2 * 60 * 1000, cooldownMs: 0, perHour: 100, numeric: false },
  // Link that lets the phone's browser save "my data", used once, quickly.
  data_export: { ttlMs: 2 * 60 * 1000, cooldownMs: 0, perHour: 10, numeric: false },
};

const generate = (numeric) =>
  numeric ? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0') : crypto.randomBytes(24).toString('base64url');

/**
 * Creates a code. Returns { code } or { error: 'cooldown' | 'too_many', retryAfter }.
 * A fixed code can be passed for test phone numbers (TEST_OTP_PHONE).
 */
const issueCode = (purpose, target, options) =>
  sequelize.transaction(async (transaction) => {
    // One at a time per person, so that requests sent at once can't each find
    // that no code was sent yet, and each send one.
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))', {
      replacements: { key: `code:${purpose}:${target}` }, transaction,
    });
    return createCode(purpose, target, options, transaction);
  });

const createCode = async (purpose, target, { fixedCode } = {}, transaction) => {
  const policy = POLICIES[purpose];
  const now = Date.now();

  if (policy.cooldownMs || policy.perHour) {
    const recent = await OtpCode.findAll({
      where: { purpose, target, created_at: { [Op.gte]: new Date(now - 3600 * 1000) } },
      order: [['created_at', 'DESC']],
      attributes: ['created_at'],
      transaction,
    });
    if (recent.length && now - recent[0].created_at.getTime() < policy.cooldownMs) {
      return { error: 'cooldown', retryAfter: Math.ceil((policy.cooldownMs - (now - recent[0].created_at.getTime())) / 1000) };
    }
    if (recent.length >= policy.perHour) {
      return { error: 'too_many', retryAfter: 3600 };
    }
  }

  // Only the newest code for a target is valid.
  await OtpCode.update({ consumed_at: new Date() }, { where: { purpose, target, consumed_at: null }, transaction });

  const code = fixedCode || generate(policy.numeric);
  await OtpCode.create(
    { purpose, target, code_hash: hash(code), expires_at: new Date(now + policy.ttlMs) },
    { transaction }
  );
  return { code, expiresIn: Math.round(policy.ttlMs / 1000) };
};

// Uses up a code. False if another request got there first, so that a code
// works once even when it is sent twice at the same moment.
const consume = async (record) => {
  const [count] = await OtpCode.update({ consumed_at: new Date() }, { where: { id: record.id, consumed_at: null } });
  return count === 1;
};

// Counts a try before the code is compared, so that guesses sent at once can't
// share one try. Returns how many there were, or null when none are left.
const takeAttempt = async (record) => {
  const [count, rows] = await OtpCode.update(
    { attempts: sequelize.literal('attempts + 1') },
    { where: { id: record.id, consumed_at: null, attempts: { [Op.lt]: MAX_ATTEMPTS } }, returning: true }
  );
  return count === 1 ? rows[0].attempts : null;
};

/**
 * Checks and uses up a code. Returns { ok: true, target } or
 * { ok: false, reason: 'invalid' | 'expired' | 'too_many_attempts' }.
 * When target is omitted (Google hand-over, data export), the code itself identifies it.
 */
const verifyCode = async (purpose, target, code) => {
  if (!code || typeof code !== 'string') return { ok: false, reason: 'invalid' };

  if (!target) {
    const record = await OtpCode.findOne({ where: { purpose, code_hash: hash(code), consumed_at: null } });
    if (!record) return { ok: false, reason: 'invalid' };
    if (record.expires_at < new Date()) return { ok: false, reason: 'expired' };
    return (await consume(record)) ? { ok: true, target: record.target } : { ok: false, reason: 'invalid' };
  }

  const record = await OtpCode.findOne({
    where: { purpose, target, consumed_at: null },
    order: [['created_at', 'DESC']],
  });
  if (!record) return { ok: false, reason: 'invalid' };
  if (record.expires_at < new Date()) return { ok: false, reason: 'expired' };
  const attempts = await takeAttempt(record);
  if (attempts === null) return { ok: false, reason: 'too_many_attempts' };

  const expected = Buffer.from(record.code_hash, 'hex');
  const given = Buffer.from(hash(code.trim()), 'hex');
  if (!crypto.timingSafeEqual(expected, given)) {
    return { ok: false, reason: attempts >= MAX_ATTEMPTS ? 'too_many_attempts' : 'invalid' };
  }
  return (await consume(record)) ? { ok: true, target } : { ok: false, reason: 'invalid' };
};

module.exports = { issueCode, verifyCode, MAX_ATTEMPTS };
