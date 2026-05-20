import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.js';
import { CreateEmployeeSchema, UpdateEmployeeSchema } from '../schemas/employees.js';
import { toFrontendUser } from '../lib/mappers.js';

const router = Router();
router.use(requireAuth);

const adminOrHead = requireRole('Admin', 'Head');
const adminOnly = requireRole('Admin');

function generateEmployeeId(role: string, existingIds: string[]): string {
  const prefixes: Record<string, string> = {
    Employee: 'EMP',
    Manager: 'MGR',
    Finance: 'FIN',
    Head: 'HEAD',
    Admin: 'ADM',
  };
  const prefix = prefixes[role] ?? 'EMP';
  const nums = existingIds
    .filter((id) => id.startsWith(prefix))
    .map((id) => parseInt(id.slice(prefix.length), 10))
    .filter((n) => !isNaN(n));
  const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
  return `${prefix}${String(next).padStart(3, '0')}`;
}

// GET /api/employees
router.get('/', async (_req, res) => {
  const users = await prisma.user.findMany({ orderBy: { lastName: 'asc' } });
  res.json(users.map(toFrontendUser));
});

// GET /api/employees/:id
router.get('/:id', async (req, res) => {
  const id = String(req.params.id);
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }
  res.json(toFrontendUser(user));
});

// POST /api/employees
router.post('/', adminOrHead, async (req: AuthRequest, res) => {
  const parsed = CreateEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const { id: providedId, password, ...fields } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { email: fields.email } });
  if (existing) {
    res.status(409).json({ error: 'EMAIL_IN_USE' });
    return;
  }

  if (fields.managerId) {
    const manager = await prisma.user.findUnique({ where: { id: fields.managerId } });
    if (!manager) {
      res.status(400).json({ error: 'INVALID_MANAGER' });
      return;
    }
    if (manager.role !== 'Manager') {
      res.status(400).json({ error: 'MANAGER_ROLE_REQUIRED' });
      return;
    }
  }

  let id = providedId;
  if (!id) {
    const allIds = (await prisma.user.findMany({ select: { id: true } })).map((u) => u.id);
    id = generateEmployeeId(fields.role, allIds);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: {
      id,
      passwordHash,
      firstName: fields.firstName,
      lastName: fields.lastName,
      email: fields.email,
      role: fields.role,
      team: fields.team,
      managerId: fields.managerId ?? null,
      jobTitle: fields.jobTitle,
    },
  });
  res.status(201).json(toFrontendUser(user));
});

// PUT /api/employees/:id
router.put('/:id', adminOrHead, async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const parsed = UpdateEmployeeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }

  if (req.userId === id && parsed.data.role && parsed.data.role !== target.role) {
    res.status(400).json({ error: 'Cannot change your own role' });
    return;
  }

  if (parsed.data.email && parsed.data.email !== target.email) {
    const emailTaken = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (emailTaken) {
      res.status(409).json({ error: 'EMAIL_IN_USE' });
      return;
    }
  }

  if (parsed.data.managerId) {
    const manager = await prisma.user.findUnique({ where: { id: parsed.data.managerId } });
    if (!manager) {
      res.status(400).json({ error: 'INVALID_MANAGER' });
      return;
    }
    if (manager.role !== 'Manager') {
      res.status(400).json({ error: 'MANAGER_ROLE_REQUIRED' });
      return;
    }
  }

  if (
    target.role === 'Manager' &&
    parsed.data.role &&
    parsed.data.role !== 'Manager'
  ) {
    const reportCount = await prisma.user.count({ where: { managerId: target.id } });
    if (reportCount > 0) {
      res.status(400).json({ error: 'MANAGER_HAS_REPORTS' });
      return;
    }
  }

  const { password, ...updateFields } = parsed.data;
  const data: Record<string, unknown> = { ...updateFields };
  if (password) data.passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.update({ where: { id }, data });
  res.json(toFrontendUser(user));
});

// DELETE /api/employees/:id
router.delete('/:id', adminOnly, async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  if (req.userId === id) {
    res.status(400).json({ error: 'SELF_DELETE' });
    return;
  }

  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) {
    res.status(404).json({ error: 'Employee not found' });
    return;
  }

  if (target.role === 'Manager') {
    const reportCount = await prisma.user.count({ where: { managerId: target.id } });
    if (reportCount > 0) {
      res.status(400).json({ error: 'MANAGER_HAS_REPORTS' });
      return;
    }
  }

  await prisma.user.delete({ where: { id } });
  res.status(204).send();
});

export default router;
