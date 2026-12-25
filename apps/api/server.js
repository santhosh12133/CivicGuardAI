const dotenv = require('dotenv');

dotenv.config();

const { createApp } = require('./src/app');
const { connectDB, sequelize } = require('./src/config/db');
const { syncSchema } = require('./src/config/schema');
const { startMaintenance } = require('./src/services/maintenance');
const { exiftool } = require('./src/utils/exiftool');

const isProduction = process.env.NODE_ENV === 'production';
const allowDatabaseSync = process.env.DB_SYNC === 'true';
const configuredOrigins = (process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean);

const PORT = Number(process.env.PORT || 5000);

// Hosts send SIGTERM before every deploy or restart and kill the process some
// seconds later (Docker: 10, AWS: 30). Finish the requests in progress first,
// so a citizen's upload isn't cut off by a deploy.
const SHUTDOWN_MS = Number(process.env.SHUTDOWN_TIMEOUT_MS || 9000);
const stopOn = (server, stopMaintenance) => {
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: finishing requests in progress`);
    setTimeout(() => {
      console.warn('Some requests did not finish in time');
      process.exit(1);
    }, SHUTDOWN_MS).unref();
    stopMaintenance();
    const closed = new Promise((resolve) => { server.close(resolve); });
    // A connection turns idle when its last reply is sent, and would then be
    // kept open for more requests.
    const closeIdle = setInterval(() => server.closeIdleConnections(), 100);
    await closed;
    clearInterval(closeIdle);
    await Promise.allSettled([sequelize.close(), exiftool.end()]);
    console.log('Stopped');
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
};

const startServer = async () => {
  try {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be configured with at least 32 characters');
    if (isProduction && configuredOrigins.length === 0) {
      // Start anyway so the mobile app (which sends no Origin) works and the
      // admin portal URL can be added after it is deployed. Until then every
      // browser origin is refused.
      console.warn('CORS_ORIGINS is not set: the admin portal will be blocked until it is configured.');
    }
    await connectDB();

    // This project currently has no migration runner. Production keeps sync disabled by
    // default; DB_SYNC=true is an explicit bootstrap switch for first deployment.
    if (!isProduction || allowDatabaseSync) {
      await syncSchema();
    }

    const app = createApp();
    const server = app.listen(PORT, '0.0.0.0', () => console.log(`CivicFix API listening on port ${PORT}`));
    // Longer than a load balancer keeps idle connections (60 s), so that it, not
    // this server, closes them. Otherwise some requests end in a random 502.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 70_000;
    // The city's file can be large and an office line slow. Node's own limit is five minutes.
    server.requestTimeout = 30 * 60_000;
    stopOn(server, startMaintenance());
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
};
startServer();
