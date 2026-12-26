const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Op } = require('sequelize');
const { Session, sequelize } = require('../models');

// Access tokens (JWT) are short-lived; the refresh token keeps a device signed
// in and is rotated on every use.
const ACCESS_TOKEN_TTL = process.env.ACCESS_TOKEN_TTL || '15m';
const REFRESH_TOKEN_DAYS = Number(process.env.REFRESH_TOKEN_DAYS || 30);
// A phone that loses the reply to a renewal only has its old refresh token, and
// so does a second tab that asks at the same moment. For this long after a
// renewal the token just replaced still works, instead of looking stolen. It
// covers the app's own time-out of 90 seconds.
const REFRESH_RETRY_MS = 120 * 1000;

const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const newRefreshToken = () => crypto.randomBytes(32).toString('base64url');

const accessTokenFor = (user, session) =>
  jwt.sign({ userId: user.id, role: user.role, sid: session.id }, process.env.JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL,
  });

const expiresInSeconds = (token) => {
  const { exp, iat } = jwt.decode(token);
  return exp - iat;
};

const clientInfo = (req) => ({
  user_agent: (req?.get?.('user-agent') || '').slice(0, 255) || null,
  ip: req?.ip || null,
});

/** Starts a session and returns the tokens the client should keep. */
const startSession = async (user, req, method = 'password') => {
  const refreshToken = newRefreshToken();
  const session = await Session.create({
    user_id: user.id,
    refresh_token_hash: hash(refreshToken),
    method,
    expires_at: new Date(Date.now() + REFRESH_TOKEN_DAYS * 24 * 3600 * 1000),
    last_used_at: new Date(),
    ...clientInfo(req),
  });
  const token = accessTokenFor(user, session);
  return { token, refreshToken, expiresIn: expiresInSeconds(token), sessionId: session.id };
};

const revokeAllSessions = async (userId, { except } = {}) => {
  const where = { user_id: userId, revoked_at: null };
  if (except) where.id = { [Op.ne]: except };
  const [count] = await Session.update({ revoked_at: new Date() }, { where });
  return count;
};

/**
 * Exchanges a refresh token for new tokens (rotation). Presenting a token
 * that was rotated away earlier (see REFRESH_RETRY_MS) means it was copied, so
 * all of the user's sessions are revoked.
 *
 * @returns {Promise<{ token, refreshToken, expiresIn, sessionId } | { error: string }>}
 */
const refreshSession = async (refreshToken, loadUser, req) => {
  if (!refreshToken || typeof refreshToken !== 'string') return { error: 'invalid' };
  const tokenHash = hash(refreshToken);

  const attributes = ['id'];
  const found =
    (await Session.findOne({ where: { refresh_token_hash: tokenHash }, attributes })) ||
    (await Session.findOne({ where: { previous_hashes: { [Op.contains]: [tokenHash] } }, attributes }));
  if (!found) return { error: 'invalid' };

  const result = await sequelize.transaction(async (transaction) => {
    // Locked, so that renewals of one session follow each other.
    const session = await Session.findByPk(found.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!session) return { error: 'invalid' };

    const previous = session.previous_hashes || [];
    const isCurrent = session.refresh_token_hash === tokenHash;
    const isRetry = !isCurrent && previous.at(-1) === tokenHash && Date.now() - session.last_used_at < REFRESH_RETRY_MS;
    if (!isCurrent && !isRetry) return { reusedBy: session.user_id };
    if (session.revoked_at || session.expires_at < new Date()) return { error: 'expired' };

    const user = await loadUser(session.user_id, { transaction });
    if (!user) return { error: 'invalid' };

    const next = newRefreshToken();
    await session.update(
      {
        refresh_token_hash: hash(next),
        // The token to compare a retry with stays last. The one a retry
        // replaces counts as copied if it ever turns up.
        previous_hashes: (isRetry
          ? [...previous.slice(0, -1), session.refresh_token_hash, tokenHash]
          : [...previous, tokenHash]
        ).slice(-20),
        // A retry does not start the time again.
        ...(isCurrent && { last_used_at: new Date() }),
        ...clientInfo(req),
      },
      { transaction }
    );
    const token = accessTokenFor(user, session);
    return { token, refreshToken: next, expiresIn: expiresInSeconds(token), sessionId: session.id };
  });

  if (!result.reusedBy) return result;
  await revokeAllSessions(result.reusedBy);
  return { error: 'reused' };
};

/** Ends the session a refresh token belongs to (sign out). */
const endSession = async (refreshToken) => {
  if (!refreshToken || typeof refreshToken !== 'string') return false;
  const [count] = await Session.update(
    { revoked_at: new Date() },
    { where: { refresh_token_hash: hash(refreshToken), revoked_at: null } }
  );
  return count > 0;
};

/** Whether the session behind an access token is still active. */
const isSessionActive = async (sessionId) => {
  if (!sessionId) return false;
  const session = await Session.findByPk(sessionId, { attributes: ['id', 'revoked_at', 'expires_at'] });
  return Boolean(session && !session.revoked_at && session.expires_at > new Date());
};

module.exports = {
  ACCESS_TOKEN_TTL,
  hash,
  startSession,
  refreshSession,
  endSession,
  revokeAllSessions,
  isSessionActive,
};
