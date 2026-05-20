import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { UpsertJournalEntrySchema } from '../schemas/journal.js';

const router = Router();
router.use(requireAuth);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toResponse(e: any) {
  return {
    employeeId: e.employeeId as string,
    date: e.date as string,
    content: e.content as string,
    ...(e.blocks != null && { blocks: e.blocks }),
    updatedAt: (e.updatedAt as Date).toISOString(),
  };
}

// GET /api/journal?employeeId=&year=&month=
router.get('/', async (req: AuthRequest, res) => {
  const q = req.query as Record<string, string | undefined>;
  const { employeeId, year, month } = q;

  let targetId = req.userId!;

  if (employeeId && employeeId !== req.userId) {
    if (!['Manager', 'Head', 'Finance', 'Admin'].includes(req.userRole ?? '')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (req.userRole === 'Manager') {
      const isReport = await prisma.user.findFirst({
        where: { id: employeeId, managerId: req.userId },
      });
      if (!isReport) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
    }
    targetId = employeeId;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = { employeeId: targetId };
  if (year && month) {
    where.date = { startsWith: `${year}-${String(parseInt(month)).padStart(2, '0')}` };
  } else if (year) {
    where.date = { startsWith: year };
  }

  const entries = await prisma.journalEntry.findMany({
    where,
    orderBy: { date: 'desc' },
  });

  res.json(entries.map(toResponse));
});

// GET /api/journal/:date — current user's entry for a specific date
router.get('/:date', async (req: AuthRequest, res) => {
  const date = String(req.params.date);

  const entry = await prisma.journalEntry.findUnique({
    where: { employeeId_date: { employeeId: req.userId!, date } },
  });

  if (!entry) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }

  res.json(toResponse(entry));
});

// PUT /api/journal/:date — upsert
router.put('/:date', async (req: AuthRequest, res) => {
  const date = String(req.params.date);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ error: 'Date must be YYYY-MM-DD' });
    return;
  }

  const parsed = UpsertJournalEntrySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }

  const entry = await prisma.journalEntry.upsert({
    where: { employeeId_date: { employeeId: req.userId!, date } },
    create: {
      employeeId: req.userId!,
      date,
      content: parsed.data.content,
      blocks: parsed.data.blocks ?? undefined,
    },
    update: {
      content: parsed.data.content,
      blocks: parsed.data.blocks ?? undefined,
    },
  });

  res.json(toResponse(entry));
});

// DELETE /api/journal/:date
router.delete('/:date', async (req: AuthRequest, res) => {
  const date = String(req.params.date);

  const existing = await prisma.journalEntry.findUnique({
    where: { employeeId_date: { employeeId: req.userId!, date } },
  });
  if (!existing) {
    res.status(404).json({ error: 'Entry not found' });
    return;
  }

  await prisma.journalEntry.delete({
    where: { employeeId_date: { employeeId: req.userId!, date } },
  });

  res.status(204).send();
});

export default router;
