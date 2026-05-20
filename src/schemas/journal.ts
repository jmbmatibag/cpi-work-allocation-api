import { z } from 'zod';

const TimeBlockSchema = z.object({
  id: z.string(),
  startTime: z.string(),
  endTime: z.string(),
  description: z.string(),
});

export const UpsertJournalEntrySchema = z.object({
  content: z.string(),
  blocks: z.array(TimeBlockSchema).nullable().optional(),
});
