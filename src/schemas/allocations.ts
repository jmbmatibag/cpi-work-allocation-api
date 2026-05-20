import { z } from 'zod';

const ActivityDataSchema = z.object({
  id: z.string(),
  team: z.string(),
  workCategory: z.string(),
  subCategory: z.string().nullable().optional(),
  workType: z.string(),
  client: z.string(),
  description: z.string(),
  percentage: z.number().int().min(0).max(100),
  expanded: z.boolean().optional().default(true),
});

const WorkStreamDataSchema = z.object({
  category: z.string().min(1),
  activities: z.array(ActivityDataSchema),
  expanded: z.boolean().optional().default(true),
});

export const UpsertDraftSchema = z.object({
  id: z.string().optional(),
  employeeId: z.string(),
  team: z.string(),
  managerId: z.string().nullable().optional(),
  month: z.string(),
  year: z.string(),
  monthIndex: z.number().int().min(0).max(11),
  streams: z.array(WorkStreamDataSchema),
});

export const ReturnForRevisionSchema = z.object({
  feedback: z.string().optional(),
});

export const FlagActivitySchema = z.object({
  reason: z.string().min(1),
});

export const ManagerEditSchema = z.object({
  streams: z.array(WorkStreamDataSchema),
  editorId: z.string(),
  editorName: z.string(),
  clearFlags: z.boolean().optional().default(true),
});
