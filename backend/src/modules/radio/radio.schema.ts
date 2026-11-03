import { z } from 'zod';

export const emptyQuerySchema = z.object({}).strict();
export const channelIdSchema = z.string().trim().min(1).max(120);
