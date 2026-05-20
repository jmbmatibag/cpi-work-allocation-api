import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  AddNameSchema,
  RenameSchema,
  AddSubCategorySchema,
  SetSubCategoryClientsSchema,
  AddWorkTypeSchema,
  SetWorkTypeParentsSchema,
  BulkInferenceRulesSchema,
} from '../schemas/settings.js';

const router = Router();
router.use(requireAuth);
const adminOnly = requireRole('Admin');

// GET /api/settings — full taxonomy snapshot (all authenticated users)
router.get('/', async (_req, res) => {
  const [teams, clients, mainCats, subCats, workTypes, inferenceRules] = await Promise.all([
    prisma.team.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.client.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.mainCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.subCategory.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { mainCategory: { select: { name: true } } },
    }),
    prisma.workType.findMany({ orderBy: { name: 'asc' } }),
    prisma.inferenceRule.findMany({ orderBy: { sortOrder: 'asc' } }),
  ]);

  res.json({
    teams: teams.map((t) => ({ id: t.id, name: t.name, sortOrder: t.sortOrder })),
    clients: clients.map((c) => ({ id: c.id, name: c.name, sortOrder: c.sortOrder })),
    mainCategories: mainCats.map((mc) => ({ id: mc.id, name: mc.name, sortOrder: mc.sortOrder })),
    subCategories: subCats.map((sc) => ({
      id: sc.id,
      name: sc.name,
      parentMainCategory: sc.mainCategory.name,
      mainCategoryId: sc.mainCategoryId,
      clients: sc.clients,
      sortOrder: sc.sortOrder,
    })),
    workTypes: workTypes.map((wt) => ({ id: wt.id, name: wt.name, parents: wt.parents })),
    inferenceRules: inferenceRules.map((ir) => ({
      id: ir.id,
      keywords: ir.keywords,
      category: ir.category,
      subCategory: ir.subCategory,
      workType: ir.workType,
      sortOrder: ir.sortOrder,
    })),
  });
});

// ── Teams ─────────────────────────────────────────────────────────────────────

router.post('/teams', adminOnly, async (req, res) => {
  const parsed = AddNameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const team = await prisma.team.create({
    data: { name: parsed.data.name, sortOrder: parsed.data.sortOrder },
  });
  res.status(201).json(team);
});

router.put('/teams/:id', adminOnly, async (req, res) => {
  const parsed = RenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const team = await prisma.team.update({
    where: { id: Number(req.params.id) },
    data: { name: parsed.data.name },
  });
  res.json(team);
});

router.delete('/teams/:id', adminOnly, async (req, res) => {
  await prisma.team.delete({ where: { id: Number(req.params.id) } });
  res.status(204).send();
});

// ── Clients ───────────────────────────────────────────────────────────────────

router.post('/clients', adminOnly, async (req, res) => {
  const parsed = AddNameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const client = await prisma.client.create({
    data: { name: parsed.data.name, sortOrder: parsed.data.sortOrder },
  });
  res.status(201).json(client);
});

router.put('/clients/:id', adminOnly, async (req, res) => {
  const parsed = RenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const client = await prisma.client.update({
    where: { id: Number(req.params.id) },
    data: { name: parsed.data.name },
  });
  res.json(client);
});

router.delete('/clients/:id', adminOnly, async (req, res) => {
  await prisma.client.delete({ where: { id: Number(req.params.id) } });
  res.status(204).send();
});

// ── Main Categories ───────────────────────────────────────────────────────────

router.post('/main-categories', adminOnly, async (req, res) => {
  const parsed = AddNameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const cat = await prisma.mainCategory.create({
    data: { name: parsed.data.name, sortOrder: parsed.data.sortOrder },
  });
  res.status(201).json(cat);
});

router.put('/main-categories/:id', adminOnly, async (req, res) => {
  const parsed = RenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const cat = await prisma.mainCategory.update({
    where: { id: Number(req.params.id) },
    data: { name: parsed.data.name },
  });
  res.json(cat);
});

router.delete('/main-categories/:id', adminOnly, async (req, res) => {
  await prisma.mainCategory.delete({ where: { id: Number(req.params.id) } });
  res.status(204).send();
});

// ── Sub-categories ────────────────────────────────────────────────────────────

router.post('/sub-categories', adminOnly, async (req, res) => {
  const parsed = AddSubCategorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const parent = await prisma.mainCategory.findUnique({
    where: { id: parsed.data.parentMainCategoryId },
  });
  if (!parent) {
    res.status(400).json({ error: 'Main category not found' });
    return;
  }
  const sub = await prisma.subCategory.create({
    data: {
      name: parsed.data.name,
      mainCategoryId: parsed.data.parentMainCategoryId,
      clients: parsed.data.clients,
      sortOrder: parsed.data.sortOrder,
    },
  });
  res.status(201).json(sub);
});

router.put('/sub-categories/:id', adminOnly, async (req, res) => {
  const parsed = RenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const sub = await prisma.subCategory.update({
    where: { id: Number(req.params.id) },
    data: { name: parsed.data.name },
  });
  res.json(sub);
});

router.patch('/sub-categories/:id/clients', adminOnly, async (req, res) => {
  const parsed = SetSubCategoryClientsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const sub = await prisma.subCategory.update({
    where: { id: Number(req.params.id) },
    data: { clients: parsed.data.clients },
  });
  res.json(sub);
});

router.delete('/sub-categories/:id', adminOnly, async (req, res) => {
  await prisma.subCategory.delete({ where: { id: Number(req.params.id) } });
  res.status(204).send();
});

// ── Work Types ────────────────────────────────────────────────────────────────

router.post('/work-types', adminOnly, async (req, res) => {
  const parsed = AddWorkTypeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const wt = await prisma.workType.create({
    data: { name: parsed.data.name, parents: parsed.data.parents },
  });
  res.status(201).json(wt);
});

router.put('/work-types/:id', adminOnly, async (req, res) => {
  const parsed = RenameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const wt = await prisma.workType.update({
    where: { id: Number(req.params.id) },
    data: { name: parsed.data.name },
  });
  res.json(wt);
});

router.patch('/work-types/:id/parents', adminOnly, async (req, res) => {
  const parsed = SetWorkTypeParentsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  const wt = await prisma.workType.update({
    where: { id: Number(req.params.id) },
    data: { parents: parsed.data.parents },
  });
  res.json(wt);
});

router.delete('/work-types/:id', adminOnly, async (req, res) => {
  await prisma.workType.delete({ where: { id: Number(req.params.id) } });
  res.status(204).send();
});

// ── Inference Rules (bulk replace) ───────────────────────────────────────────

router.put('/inference-rules', adminOnly, async (req, res) => {
  const parsed = BulkInferenceRulesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Validation error', issues: parsed.error.issues });
    return;
  }
  await prisma.$transaction([
    prisma.inferenceRule.deleteMany({}),
    ...parsed.data.rules.map((rule, i) =>
      prisma.inferenceRule.create({
        data: {
          keywords: rule.keywords,
          category: rule.category,
          subCategory: rule.subCategory ?? null,
          workType: rule.workType,
          sortOrder: rule.sortOrder ?? i,
        },
      })
    ),
  ]);
  const rules = await prisma.inferenceRule.findMany({ orderBy: { sortOrder: 'asc' } });
  res.json(rules);
});

export default router;
