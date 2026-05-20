import 'dotenv/config';
import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { ZodError } from 'zod';
import { Prisma } from './generated/prisma/client.js';
import { prisma } from './lib/prisma.js';
import authRouter from './routes/auth.js';
import settingsRouter from './routes/settings.js';
import employeesRouter from './routes/employees.js';
import allocationsRouter from './routes/allocations.js';
import journalRouter from './routes/journal.js';

// Fail fast on misconfiguration. A missing JWT_SECRET would otherwise surface
// as a 500 on every auth attempt; a missing CORS_ORIGIN would silently allow
// any origin (which browsers reject when credentials are also set, breaking
// the frontend in a confusing way).
const required = ['JWT_SECRET', 'DATABASE_URL', 'CORS_ORIGIN'] as const;
for (const k of required) {
  if (!process.env[k]) throw new Error(`Missing required env: ${k}`);
}
if (process.env.JWT_SECRET!.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 chars');
}

const app = express();

// Behind Nginx, req.ip is 127.0.0.1 without this. Required for
// express-rate-limit to key off the real client IP.
app.set('trust proxy', 1);

app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN!.split(',').map((s) => s.trim()),
    credentials: true,
  })
);
app.use(express.json({ limit: '256kb' }));
app.use(cookieParser());
app.use(pinoHttp());

app.get('/api/health', async (_req, res, next) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', time: new Date().toISOString() });
  } catch (err) {
    next(err);
  }
});

app.use('/api/auth', authRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/employees', employeesRouter);
app.use('/api/allocations', allocationsRouter);
app.use('/api/journal', journalRouter);

// Global error handler — MUST be the last middleware. Without this, Express 5
// renders unhandled errors as an HTML page with the full stack trace, leaking
// internals (and Prisma errors look like 500s instead of clean 409/404 JSON).
const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({ error: 'Validation error', issues: err.issues });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'UNIQUE_CONSTRAINT', target: err.meta?.target });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    if (err.code === 'P2003') {
      res.status(409).json({ error: 'FK_CONSTRAINT', target: err.meta?.field_name });
      return;
    }
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    res.status(400).json({ error: 'Invalid query parameters' });
    return;
  }
  const logger = (req as { log?: { error: (e: unknown, msg?: string) => void } }).log;
  if (logger) logger.error(err, 'Unhandled error');
  else console.error('Unhandled error', err);
  res.status(500).json({ error: 'Internal server error' });
};
app.use(errorHandler);

const port = Number(process.env.PORT) || 4000;
app.listen(port, () => {
  console.log(`API listening on http://localhost:${port}`);
});
