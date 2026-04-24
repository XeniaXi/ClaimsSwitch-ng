import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import env from './config/env';
import logger from './utils/logger';
import { errorMiddleware, notFoundMiddleware } from './middleware/error.middleware';

// ── Route Imports ──────────────────────────────────────────────────────────
import authRoutes from './modules/auth/auth.routes';
import tenantRoutes from './modules/tenants/tenant.routes';
import hospitalRoutes from './modules/hospitals/hospital.routes';
import memberRoutes from './modules/members/member.routes';
import eligibilityRoutes from './modules/eligibility/eligibility.routes';
import claimRoutes from './modules/claims/claim.routes';
import riskRoutes from './modules/risk/risk.routes';
import settlementRoutes from './modules/settlements/settlement.routes';
import auditRoutes from './modules/audit/audit.routes';
import webhookRoutes from './modules/webhooks/webhook.routes';
import sandboxRoutes from './modules/sandbox/sandbox.routes';

const app = express();

// ── Security & Parsing ─────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || env.CORS_ORIGINS.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked: ${origin}`));
    }
  },
  credentials: true,
}));
app.use(compression());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ── Rate Limiting ──────────────────────────────────────────────────────────
app.use('/api', rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  message: { success: false, message: 'Too many requests. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
}));

// ── Health Check ───────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'ClaimsSwitch API',
    version: '0.1.0',
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
  });
});

// ── API Routes ─────────────────────────────────────────────────────────────
const API = '/api/v1';
app.use(`${API}/auth`, authRoutes);
app.use(`${API}/tenants`, tenantRoutes);
app.use(`${API}/hospitals`, hospitalRoutes);
app.use(`${API}/members`, memberRoutes);
app.use(`${API}/eligibility`, eligibilityRoutes);
app.use(`${API}/claims`, claimRoutes);
app.use(`${API}/risk`, riskRoutes);
app.use(`${API}/settlements`, settlementRoutes);
app.use(`${API}/audit-logs`, auditRoutes);
app.use(`${API}/webhooks`, webhookRoutes);
app.use(`${API}/sandbox`, sandboxRoutes);

// ── Error Handling ─────────────────────────────────────────────────────────
app.use(notFoundMiddleware);
app.use(errorMiddleware);

// ── Start Server ───────────────────────────────────────────────────────────
const server = app.listen(env.PORT, () => {
  logger.info(`🚀 ClaimsSwitch API running on http://localhost:${env.PORT}`);
  logger.info(`📋 Environment: ${env.NODE_ENV}`);
  logger.info(`🔗 API Base: http://localhost:${env.PORT}/api/v1`);
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down gracefully...');
  server.close(() => process.exit(0));
});

export default app;
