import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole, AuthRequest } from '../middleware/auth.js';
import {
  UpsertDraftSchema,
  ReturnForRevisionSchema,
  FlagActivitySchema,
  ManagerEditSchema,
} from '../schemas/allocations.js';
import { toFrontendRecord, flattenStreams, StreamsInput } from '../lib/mappers.js';

const router = Router();
router.use(requireAuth);

const managerOrAbove = requireRole('Manager', 'Head', 'Finance', 'Admin');

const INCLUDE_FULL = { activities: true, employee: true, manager: true } as const;

function generateAllocationId(year: string): string {
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ALC-${year}-${suffix}`;
}

// POST /api/allocations — upsert draft
router.post('/', async (req: AuthRequest, res) => {
  const parsed = UpsertDraftSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const d = parsed.data;

  if (req.userRole === 'Employee' && d.employeeId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  if (req.userRole === 'Manager') {
    const isReport = await prisma.user.findFirst({
      where: { id: d.employeeId, managerId: req.userId },
    });
    if (!isReport) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
  }

  const existing = await prisma.allocationRecord.findUnique({
    where: { employeeId_month_year: { employeeId: d.employeeId, month: d.month, year: d.year } },
  });

  if (existing?.status === 'Approved') {
    res.status(409).json({ error: 'Cannot overwrite an approved allocation' });
    return;
  }

  const recordId = existing?.id ?? d.id ?? generateAllocationId(d.year);
  const activities = flattenStreams(d.streams as unknown as StreamsInput);

  const record = await prisma.$transaction(async (tx) => {
    if (existing) {
      await tx.allocationActivity.deleteMany({ where: { recordId: existing.id } });
      await tx.allocationRecord.update({
        where: { id: existing.id },
        data: {
          team: d.team,
          managerId: d.managerId ?? null,
          monthIndex: d.monthIndex,
          activities: { create: activities },
        },
      });
      return tx.allocationRecord.findUnique({
        where: { id: existing.id },
        include: INCLUDE_FULL,
      });
    } else {
      return tx.allocationRecord.create({
        data: {
          id: recordId,
          employeeId: d.employeeId,
          team: d.team,
          managerId: d.managerId ?? null,
          month: d.month,
          year: d.year,
          monthIndex: d.monthIndex,
          status: 'Draft',
          activities: { create: activities },
        },
        include: INCLUDE_FULL,
      });
    }
  });

  res.status(existing ? 200 : 201).json(toFrontendRecord(record));
});

// GET /api/allocations — list with role-based scoping
router.get('/', async (req: AuthRequest, res) => {
  const q = req.query as Record<string, string | undefined>;
  const { employeeId, managerId, month, year, status } = q;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {};

  if (req.userRole === 'Employee') {
    where.employeeId = req.userId;
  } else if (req.userRole === 'Manager') {
    const reports = await prisma.user.findMany({
      where: { managerId: req.userId },
      select: { id: true },
    });
    const reportIds = reports.map((r) => r.id);
    if (employeeId) {
      if (!reportIds.includes(employeeId)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      where.employeeId = employeeId;
    } else {
      where.employeeId = { in: reportIds };
    }
  } else {
    if (employeeId) where.employeeId = employeeId;
  }

  if (managerId && req.userRole !== 'Employee') where.managerId = managerId;
  if (month) where.month = month;
  if (year) where.year = year;
  if (status) where.status = status;

  const records = await prisma.allocationRecord.findMany({
    where,
    include: INCLUDE_FULL,
    orderBy: [{ year: 'desc' }, { monthIndex: 'desc' }],
  });

  res.json(records.map(toFrontendRecord));
});

// GET /api/allocations/:id
router.get('/:id', async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const record = await prisma.allocationRecord.findUnique({
    where: { id },
    include: INCLUDE_FULL,
  });

  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }

  if (req.userRole === 'Employee' && record.employeeId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  if (req.userRole === 'Manager') {
    const isReport = await prisma.user.findFirst({
      where: { id: record.employeeId, managerId: req.userId },
    });
    if (!isReport) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
  }

  res.json(toFrontendRecord(record));
});

// POST /api/allocations/:id/submit
router.post('/:id/submit', async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const record = await prisma.allocationRecord.findUnique({
    where: { id },
    include: INCLUDE_FULL,
  });
  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }

  if (req.userRole === 'Employee' && record.employeeId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  if (!['Draft', 'NeedsRevision'].includes(record.status)) {
    res.status(409).json({ error: `Cannot submit from status "${record.status}"` });
    return;
  }

  const updated = await prisma.allocationRecord.update({
    where: { id: record.id },
    data: { status: 'PendingReview', submittedAt: new Date() },
    include: INCLUDE_FULL,
  });

  res.json(toFrontendRecord(updated));
});

// POST /api/allocations/:id/approve
router.post('/:id/approve', managerOrAbove, async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const record = await prisma.allocationRecord.findUnique({
    where: { id },
    include: INCLUDE_FULL,
  });
  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }

  if (req.userRole === 'Manager' && record.managerId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const updated = await prisma.allocationRecord.update({
    where: { id: record.id },
    data: { status: 'Approved', reviewedAt: new Date(), feedback: null },
    include: INCLUDE_FULL,
  });

  res.json(toFrontendRecord(updated));
});

// POST /api/allocations/:id/return
router.post('/:id/return', managerOrAbove, async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const parsed = ReturnForRevisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const record = await prisma.allocationRecord.findUnique({
    where: { id },
    include: INCLUDE_FULL,
  });
  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }

  if (req.userRole === 'Manager' && record.managerId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const updated = await prisma.allocationRecord.update({
    where: { id: record.id },
    data: {
      status: 'NeedsRevision',
      reviewedAt: new Date(),
      feedback: parsed.data.feedback ?? null,
    },
    include: INCLUDE_FULL,
  });

  res.json(toFrontendRecord(updated));
});

// POST /api/allocations/:id/manager-edit
router.post('/:id/manager-edit', managerOrAbove, async (req: AuthRequest, res) => {
  const id = String(req.params.id);

  const parsed = ManagerEditSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const record = await prisma.allocationRecord.findUnique({ where: { id } });
  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }

  if (req.userRole === 'Manager' && record.managerId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const activities = flattenStreams(parsed.data.streams as unknown as StreamsInput);

  const updated = await prisma.$transaction(async (tx) => {
    await tx.allocationActivity.deleteMany({ where: { recordId: record.id } });
    await tx.allocationRecord.update({
      where: { id: record.id },
      data: {
        lastEditedByUserId: parsed.data.editorId,
        lastEditedByUserName: parsed.data.editorName,
        lastEditedAt: new Date(),
        activities: { create: activities },
      },
    });
    return tx.allocationRecord.findUnique({
      where: { id: record.id },
      include: INCLUDE_FULL,
    });
  });

  res.json(toFrontendRecord(updated));
});

// PATCH /api/allocations/:id/activities/:activityId/flag
router.patch('/:id/activities/:activityId/flag', managerOrAbove, async (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const activityId = String(req.params.activityId);

  const parsed = FlagActivitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const record = await prisma.allocationRecord.findUnique({ where: { id } });
  if (!record) {
    res.status(404).json({ error: 'Allocation not found' });
    return;
  }
  if (req.userRole === 'Manager' && record.managerId !== req.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const activity = await prisma.allocationActivity.findFirst({
    where: { id: activityId, recordId: id },
  });
  if (!activity) {
    res.status(404).json({ error: 'Activity not found' });
    return;
  }

  await prisma.allocationActivity.update({
    where: { id: activity.id },
    data: { flagReason: parsed.data.reason, flaggedAt: new Date() },
  });

  const updated = await prisma.allocationRecord.findUnique({
    where: { id },
    include: INCLUDE_FULL,
  });
  res.json(toFrontendRecord(updated));
});

// DELETE /api/allocations/:id/activities/:activityId/flag
router.delete(
  '/:id/activities/:activityId/flag',
  managerOrAbove,
  async (req: AuthRequest, res) => {
    const id = String(req.params.id);
    const activityId = String(req.params.activityId);

    const record = await prisma.allocationRecord.findUnique({ where: { id } });
    if (!record) {
      res.status(404).json({ error: 'Allocation not found' });
      return;
    }
    if (req.userRole === 'Manager' && record.managerId !== req.userId) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const activity = await prisma.allocationActivity.findFirst({
      where: { id: activityId, recordId: id },
    });
    if (!activity) {
      res.status(404).json({ error: 'Activity not found' });
      return;
    }

    await prisma.allocationActivity.update({
      where: { id: activity.id },
      data: { flagReason: null, flaggedAt: null },
    });

    const updated = await prisma.allocationRecord.findUnique({
      where: { id },
      include: INCLUDE_FULL,
    });
    res.json(toFrontendRecord(updated));
  }
);

export default router;
