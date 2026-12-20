import { z } from 'zod';
import { PROJECT_CATEGORIES } from '../src/data/projects.ts';
import { RESOURCE_CATEGORIES } from '../src/data/resources.ts';
import type { ProjectCategory, ResourceCategory } from '../src/types.ts';

const emailSchema = z
  .string()
  .trim()
  .min(3, 'Enter a valid email address.')
  .max(254, 'That email is too long.')
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.')
  .transform((value) => value.toLowerCase());

const newPasswordSchema = z
  .string()
  .min(12, 'Use at least 12 characters for your password.')
  .max(128, 'Keep the password under 128 characters.');

export const registerSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(128, 'Keep the password under 128 characters.'),
});

export const emailOnlySchema = z.object({
  email: emailSchema,
});

const authTokenSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{43}$/, 'This link is invalid or has expired.');

export const confirmEmailSchema = z.object({
  token: authTokenSchema,
});

export const resetPasswordSchema = z.object({
  token: authTokenSchema,
  password: newPasswordSchema,
});

export const changePasswordSchema = z.object({
  currentPassword: z
    .string()
    .min(1, 'Enter your current password.')
    .max(128, 'Keep the password under 128 characters.'),
  newPassword: newPasswordSchema,
});

export const deleteAccountSchema = z.object({
  password: z
    .string()
    .min(1, 'Enter your password.')
    .max(128, 'Keep the password under 128 characters.'),
});

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(tag);
    if (result.length === 4) break;
  }
  return result;
}

export const listingSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Use at least 2 characters.')
    .max(40, 'Keep the name under 40 characters.'),
  website: z
    .string()
    .trim()
    .min(1, 'Add the public website for your server.')
    .max(300, 'Keep the website under 300 characters.'),
  version: z
    .string()
    .trim()
    .min(1, 'Add a version, like v83 or v264.')
    .max(20, 'Keep the version under 20 characters.'),
  era: z.enum(['classic', 'postbb', 'modern']),
  rates: z
    .string()
    .trim()
    .max(80, 'Keep rates under 80 characters.')
    .optional()
    .default(''),
  description: z
    .string()
    .trim()
    .min(20, 'Write at least 20 characters.')
    .max(240, 'Keep the description under 240 characters.'),
  tags: z
    .array(z.string())
    .optional()
    .default([])
    .transform(normalizeTags)
    .refine((tags) => tags.every((tag) => tag.length <= 24), {
      message: 'Keep each tag to 24 characters.',
    }),
});

export const visibilitySchema = z.object({
  hidden: z.boolean(),
});

const submissionNotesSchema = z
  .string()
  .trim()
  .max(500, 'Keep notes under 500 characters.')
  .optional()
  .default('');

export const submissionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('project'),
    name: z
      .string()
      .trim()
      .min(2, 'Use at least 2 characters for the project name.')
      .max(80, 'Keep the project name under 80 characters.'),
    repo: z
      .string()
      .trim()
      .min(1, 'Add a GitHub repository as owner/name or a GitHub URL.')
      .max(300, 'Keep the repository under 300 characters.'),
    category: z.enum(
      PROJECT_CATEGORIES as [ProjectCategory, ...ProjectCategory[]],
    ),
    summary: z
      .string()
      .trim()
      .min(20, 'Write at least 20 characters for the summary.')
      .max(240, 'Keep the summary under 240 characters.'),
    notes: submissionNotesSchema,
  }),
  z.object({
    kind: z.literal('resource'),
    title: z
      .string()
      .trim()
      .min(2, 'Use at least 2 characters for the resource title.')
      .max(120, 'Keep the title under 120 characters.'),
    url: z
      .string()
      .trim()
      .min(1, 'Add a web address, like https://example.com.')
      .max(500, 'Keep the web address under 500 characters.'),
    category: z.enum(
      RESOURCE_CATEGORIES as [ResourceCategory, ...ResourceCategory[]],
    ),
    description: z
      .string()
      .trim()
      .min(20, 'Write at least 20 characters for the description.')
      .max(240, 'Keep the description under 240 characters.'),
    notes: submissionNotesSchema,
  }),
]);

export const reviewSubmissionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  staffNote: z
    .string()
    .trim()
    .max(500, 'Keep the staff note under 500 characters.')
    .optional(),
});

export const reviewProjectCandidateSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  category: z
    .enum(PROJECT_CATEGORIES as [ProjectCategory, ...ProjectCategory[]])
    .optional(),
});

const mergeListSchema = z
  .array(z.unknown())
  .optional()
  .default([])
  .transform((items) => [
    ...new Set(
      items.filter(
        (item): item is string => typeof item === 'string' && item.length > 0,
      ),
    ),
  ]);

export const mergeAccountSchema = z.object({
  projects: mergeListSchema,
  resources: mergeListSchema,
  progress: mergeListSchema,
});
