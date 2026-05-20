import { Router } from 'express';
import { randomInt } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { prisma } from '../lib/prisma.js';
import { sendOtpEmail } from '../lib/mailer.js';
import { RequestOtpSchema, VerifyOtpSchema } from '../schemas/auth.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Read once at module load so config issues fail at boot, not at request time.
const JWT_SECRET = process.env.JWT_SECRET!;

const requestOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Try again in 15 minutes.' },
});

// Without this, an attacker can brute-force the 6-digit code: ~6k attempts
// possible inside the 10-min TTL even with bcrypt. Combined with the per-OTP
// attempt counter below, brute force becomes infeasible.
const verifyOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts.' },
});

const COOKIE_NAME = 'auth_token';
const OTP_TTL_MS = 10 * 60 * 1000;
const BCRYPT_ROUNDS = 12;
const MAX_OTP_ATTEMPTS = 5;

function issueAuthCookie(res: import('express').Response, userId: string, role: string): void {
  const token = jwt.sign({ sub: userId, role }, JWT_SECRET, {
    expiresIn: '24h',
    algorithm: 'HS256',
  });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000,
    path: '/',
  });
}

// POST /api/auth/request-otp
router.post('/request-otp', requestOtpLimiter, async (req, res, next) => {
  try {
    const parsed = RequestOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
      return;
    }

    const { email } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    // Same response regardless of whether the user exists (no email enumeration).
    if (!user) {
      res.json({ message: 'If that email is registered, a code has been sent.' });
      return;
    }

    await prisma.otpCode.deleteMany({ where: { userId: user.id } });

    // crypto.randomInt is CSPRNG-backed and uniform — Math.random is neither.
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const codeHash = await bcrypt.hash(code, BCRYPT_ROUNDS);
    const expiresAt = new Date(Date.now() + OTP_TTL_MS);

    await prisma.otpCode.create({
      data: { userId: user.id, codeHash, expiresAt },
    });

    await sendOtpEmail(email, code);
    res.json({ message: 'If that email is registered, a code has been sent.' });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/verify-otp
router.post('/verify-otp', verifyOtpLimiter, async (req, res, next) => {
  try {
    const parsed = VerifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request', issues: parsed.error.issues });
      return;
    }

    const { email, code } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      res.status(401).json({ error: 'Invalid code or email' });
      return;
    }

    const otp = await prisma.otpCode.findFirst({
      where: { userId: user.id, used: false, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });

    if (!otp) {
      res.status(401).json({ error: 'Invalid code or email' });
      return;
    }

    if (otp.attempts >= MAX_OTP_ATTEMPTS) {
      // Burn this OTP — user must request a new one.
      await prisma.otpCode.update({ where: { id: otp.id }, data: { used: true } });
      res.status(401).json({ error: 'Too many attempts. Request a new code.' });
      return;
    }

    const ok = await bcrypt.compare(code, otp.codeHash);
    if (!ok) {
      await prisma.otpCode.update({
        where: { id: otp.id },
        data: { attempts: { increment: 1 } },
      });
      res.status(401).json({ error: 'Invalid code or email' });
      return;
    }

    await prisma.otpCode.update({ where: { id: otp.id }, data: { used: true } });
    issueAuthCookie(res, user.id, user.role);

    res.json({
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: user.role,
        team: user.team,
        jobTitle: user.jobTitle,
        managerId: user.managerId,
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.userId },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        team: true,
        jobTitle: true,
        managerId: true,
      },
    });

    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }

    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout
router.post('/logout', (_req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
  });
  res.json({ message: 'Logged out' });
});

export default router;
