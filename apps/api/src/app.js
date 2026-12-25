const express = require('express');
const cors = require('cors');
const compression = require('compression');
const authRoutes = require('./routes/authRoutes');
const issueRoutes = require('./routes/issueRoutes');
const accountRoutes = require('./routes/accountRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const auditRoutes = require('./routes/auditRoutes');
const repairRoutes = require('./routes/repairRoutes');
const { router: cityRoutes } = require('./routes/cityRoutes');
const trialRoutes = require('./routes/trialRoutes');
const errorHandler = require('./middleware/errorHandler');
const requestContext = require('./middleware/requestContext');
const { createRateLimiter } = require('./middleware/rateLimiter');
const { sequelize } = require('./config/db');
const { UPLOADS_DIR, UPLOAD_NAME, findPhoto, findThumbnail } = require('./utils/photoStore');

// Builds the Express application without opening a port or touching the
// database schema, so it can be started by server.js or by the test suite.
const createApp = () => {
  const app = express();
  const isProduction = process.env.NODE_ENV === 'production';
  app.disable('x-powered-by');
  if (isProduction) app.set('trust proxy', 1);

  app.use(requestContext);

  const configuredOrigins = (process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);
  const corsOptions = {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (configuredOrigins.includes(origin)) return callback(null, true);
      if (!isProduction && configuredOrigins.length === 0) return callback(null, true);
      const error = new Error('Origin not allowed by CORS');
      error.statusCode = 403;
      return callback(error);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    // What the portal's scripts may read besides the body.
    exposedHeaders: ['X-Total-Count', 'X-Request-Id', 'Retry-After', 'Content-Disposition'],
    maxAge: 600, // let browsers reuse a preflight answer for 10 minutes
    optionsSuccessStatus: 204,
  };

  app.use(cors(corsOptions));
  app.use(compression()); // JSON and CSV; photos are already compressed and skipped
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // The API serves data and photos, never pages: nothing may run or be framed.
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProduction) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });

  // Global abuse protection. For multiple API instances, use a shared Redis-backed limiter.
  // Requests per minute per client IP. Several staff behind one office
  // connection share an IP, so keep this generous; RATE_LIMIT_MAX overrides it.
  const rateLimitMax = Number.parseInt(process.env.RATE_LIMIT_MAX || '', 10) || 300;
  app.use(createRateLimiter({
    windowMs: 60 * 1000,
    max: rateLimitMax,
    message: 'Too many requests. Please try again later.',
  }));

  // No endpoint takes a list in its query string. Refusing repeated parameters
  // here means a handler can rely on every value being plain text.
  app.use((req, res, next) => {
    const repeated = Object.keys(req.query).find((name) => typeof req.query[name] !== 'string');
    if (repeated === undefined) return next();
    return res.status(400).json({ message: `Send "${repeated}" only once` });
  });

  // Evidence photos, from the photos table; ?size=thumb gives the small copy for
  // lists. Files that exist only on disk, from before photos were stored in the
  // database, are still served from the local folder.
  app.get('/uploads/:name', async (req, res, next) => {
    const { name } = req.params;
    if (!UPLOAD_NAME.test(name)) return res.status(404).json({ message: 'Photo not found' });
    res.set('Cache-Control', isProduction ? 'public, max-age=86400' : 'no-cache');
    try {
      const photo = req.query.size === 'thumb' ? await findThumbnail(name) : await findPhoto(name);
      if (photo) {
        res.type(photo.mime_type);
        return res.send(photo.data);
      }
    } catch (error) {
      return next(error);
    }
    return res.sendFile(name, { root: UPLOADS_DIR, dotfiles: 'deny' }, (error) => {
      if (error && !res.headersSent) res.status(404).json({ message: 'Photo not found' });
    });
  });
  app.get('/', (req, res) => res.json({ service: 'CivicFix API', status: 'ok' }));
  app.get('/health', async (req, res) => {
    try {
      await sequelize.authenticate();
      return res.json({ status: 'ok', database: 'ok' });
    } catch (error) {
      return res.status(503).json({ status: 'degraded', database: 'unavailable' });
    }
  });
  app.use('/api/auth', authRoutes);
  app.use('/api/account', accountRoutes);
  app.use('/api/issues', issueRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/audit', auditRoutes);
  app.use('/api/repair-checks', repairRoutes);
  app.use('/api/city', cityRoutes);
  app.use('/api/trials', trialRoutes);
  app.use((req, res) => res.status(404).json({ message: 'Not found' }));
  app.use(errorHandler);

  return app;
};

module.exports = { createApp };
