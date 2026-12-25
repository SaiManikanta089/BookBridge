import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { getPool, testDatabaseConnection } from './db/pool.js';
import { defaultEmailService } from './services/emailService.js';
import { defaultStorageService } from './services/storageService.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createStudentVerificationRouter } from './routes/studentVerificationRoutes.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createPlatformRouter } from './routes/platformRoutes.js';
import { createBookRouter } from './routes/bookRoutes.js';
import { createBorrowingRouter } from './routes/borrowingRoutes.js';
import { createChatRouter } from './routes/chatRoutes.js';
import { createNotificationRouter } from './routes/notificationRoutes.js';

export function createApp({
  getDb = getPool,
  emailService = defaultEmailService,
  storageService = defaultStorageService,
  getIo = () => null,
  config = env,
  rateLimitEnabled = true,
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  if (config.isProduction) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  const allowedOrigins = config.frontendOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS policy.'));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Health & readiness probe (never exposes secrets or credentials)
  app.get('/api/health', async (_req, res) => {
    let dbStatus = 'not_configured';
    if (config.databaseUrl || getDb !== getPool) {
      try {
        await testDatabaseConnection(getDb());
        dbStatus = 'connected';
      } catch {
        dbStatus = 'unreachable';
      }
    }

    const smtpConfigured = emailService.isConfigured();
    const storageConfigured = storageService.isConfigured();
    const storageConfigStatus =
      typeof storageService.getConfigStatus === 'function'
        ? storageService.getConfigStatus()
        : undefined;
    const status = dbStatus === 'connected' ? 'ok' : 'degraded';

    res.status(status === 'ok' ? 200 : 503).json({
      status,
      service: 'bookbridge-api',
      database: dbStatus,
      smtpConfigured,
      storageDriver: storageService.driverName,
      storageConfigured,
      ...(!storageConfigured && storageConfigStatus ? { storageConfigStatus } : {}),
      allowedDomain: config.allowedEmailDomain,
    });
  });

  app.use(
    '/api/auth',
    createAuthRouter({ getDb, emailService, config, rateLimitEnabled })
  );

  app.use(
    '/api/student-verification',
    createStudentVerificationRouter({
      getDb,
      storageService,
      config,
      rateLimitEnabled,
    })
  );

  app.use(
    '/api/admin',
    createAdminRouter({ getDb, storageService, config, rateLimitEnabled })
  );

  app.use('/api/platform', createPlatformRouter({ getDb, config }));

  app.use(
    '/api/books',
    createBookRouter({ getDb, storageService, config, rateLimitEnabled })
  );

  app.use(
    '/api/borrowing-requests',
    createBorrowingRouter({ getDb, getIo, config })
  );

  app.use(
    '/api/conversations',
    createChatRouter({ getDb, getIo, config, rateLimitEnabled })
  );

  app.use('/api/notifications', createNotificationRouter({ getDb, config }));

  // 404 handler for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'NOT_FOUND',
    });
  });

  // Centralized error handler — never leaks stack traces, passwords, OTPs, or SQL details
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
    }

    if (err.message === 'Origin not allowed by CORS policy.') {
      return res.status(403).json({
        error: 'Cross-origin request denied.',
        code: 'CORS_DENIED',
      });
    }

    const statusCode = Number.isInteger(err.statusCode) ? err.statusCode : 500;
    if (statusCode >= 500) {
      console.error('Server error:', err.code || err.name, err.message);
    }

    res.status(statusCode).json({
      error:
        statusCode >= 500 && config.isProduction
          ? 'An unexpected server error occurred. Please try again later.'
          : err.message || 'An unexpected error occurred.',
      code: err.code || 'INTERNAL_ERROR',
    });
  });

  return app;
}
