import { z } from 'zod';

const UserRoleEnum = z.enum(['Employee', 'Manager', 'Head', 'Finance', 'Admin']);

export const CreateEmployeeSchema = z.object({
  id: z.string().optional(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  email: z.string().email(),
  password: z.string().min(6),
  role: UserRoleEnum,
  team: z.string().min(1),
  managerId: z.string().nullable().optional(),
  jobTitle: z.string().min(1),
});

export const UpdateEmployeeSchema = z.object({
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
  email: z.string().email().optional(),
  password: z.string().min(6).optional(),
  role: UserRoleEnum.optional(),
  team: z.string().min(1).optional(),
  managerId: z.string().nullable().optional(),
  jobTitle: z.string().min(1).optional(),
});
