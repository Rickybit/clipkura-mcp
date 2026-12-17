import { z } from 'zod';
import { PROJECT_ICON_NAMES, type ProjectIconName } from '../core/projectIcons.js';
import { isSafeHttpUrl } from '../core/url.js';

export const ItemKindSchema = z.enum(['tweet', 'article', 'idea']);
export const ItemStatusSchema = z.enum(['inbox', 'active', 'reference', 'done', 'archived']);
export const ProjectStatusSchema = z.enum(['active', 'planning', 'paused', 'done']);
export const ProjectRoleSchema = z.enum([
  'idea',
  'reference',
  'architecture',
  'ui_design',
  'model_tool',
  'decision',
  'todo',
]);
export const LinkRelationSchema = z.enum([
  'inspired_by',
  'related',
  'explains',
  'implements',
  'supersedes',
]);

// Re-exported for existing importers; new code should import from core/.
export { isSafeHttpUrl } from '../core/url.js';

export const SafeHttpUrlSchema = z
  .string()
  .trim()
  .min(1, 'URL cannot be empty')
  .refine(isSafeHttpUrl, {
    message: 'URL must be a valid http:// or https:// URL',
  });

/**
 * Accepts null/undefined/empty string (normalized to null by callers) or a valid http(s) URL.
 * Kept free of ZodEffects transforms so MCP JSON Schema generation emits a clean string|null schema.
 */
export const OptionalSafeHttpUrlSchema = z
  .string()
  .trim()
  .refine((raw) => raw === '' || isSafeHttpUrl(raw), {
    message: 'URL must be a valid http:// or https:// URL',
  })
  .nullable()
  .optional();

export const ProjectAssignmentInputSchema = z.union([
  z.string().trim().min(1),
  z.object({
    slug: z.string().trim().min(1),
    role: ProjectRoleSchema.optional(),
    note: z.string().nullable().optional(),
  }),
]);

export const RelatedItemInputSchema = z.union([
  z.number().int().positive(),
  z.object({
    targetId: z.number().int().positive(),
    relation: LinkRelationSchema.optional(),
    note: z.string().nullable().optional(),
  }),
]);

export const PairedIdeaInputSchema = z.object({
  title: z.string().trim().min(1),
  body: z.string().optional().default(''),
  tags: z.array(z.string()).optional(),
  projectSlugs: z.array(z.string().trim().min(1)).optional(),
});

/**
 * Explicitly strips unknown fields (such as client-supplied `id` or `createdAt`)
 * to prevent mass assignment.
 */
export const CreateItemBodySchema = z
  .object({
    kind: ItemKindSchema,
    title: z.string().trim().min(1, 'title is required'),
    body: z.string().optional().default(''),
    url: OptionalSafeHttpUrlSchema,
    author: z.string().nullable().optional(),
    memo: z.string().nullable().optional(),
    sourceDate: z.string().nullable().optional(),
    status: ItemStatusSchema.optional(),
    tags: z.array(z.string()).optional(),
    rawMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
    projectSlugs: z.array(ProjectAssignmentInputSchema).optional(),
    relatedItemIds: z.array(RelatedItemInputSchema).optional(),
    pairedIdea: PairedIdeaInputSchema.optional(),
  })
  .strip();

export const UpdateItemBodySchema = z
  .object({
    kind: ItemKindSchema.optional(),
    title: z.string().trim().min(1, 'title cannot be empty').optional(),
    body: z.string().optional(),
    url: OptionalSafeHttpUrlSchema,
    author: z.string().nullable().optional(),
    memo: z.string().nullable().optional(),
    sourceDate: z.string().nullable().optional(),
    status: ItemStatusSchema.optional(),
    tags: z.array(z.string()).optional(),
    rawMetadata: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .strip();

export const LinkBodySchema = z
  .object({
    targetId: z.number().int().positive(),
    relation: LinkRelationSchema.optional(),
    note: z.string().nullable().optional(),
  })
  .strip();

export const UpsertProjectBodySchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9-_]*$/i, 'slug must use letters, numbers, hyphens, or underscores')
      .optional(),
    name: z.string().trim().min(1, 'name is required'),
    description: z.string().optional(),
    goal: z.string().optional(),
    constraints: z.string().optional(),
    status: ProjectStatusSchema.optional(),
    /** An icon the user chose, or null to have it follow the name again; left out, the icon stays as it is. */
    icon: z.enum(PROJECT_ICON_NAMES as [ProjectIconName, ...ProjectIconName[]]).nullable().optional(),
  })
  .strip();

export const GenerateProposalsBodySchema = z
  .object({
    scope: z.enum(['unassigned', 'all']).optional(),
  })
  .strip();

export const AcceptProposalBodySchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9][a-z0-9-_]*$/i, 'slug must use letters, numbers, hyphens, or underscores')
      .optional(),
    description: z.string().max(2000).optional(),
    goal: z.string().max(2000).optional(),
    itemIds: z.array(z.number().int().positive()).max(1000).optional(),
  })
  .strip();

export const RunRecommendationsBodySchema = z
  .object({
    regenerateKeywords: z.boolean().optional(),
  })
  .strip();

export const SaveRecommendationBodySchema = z
  .object({
    projectSlug: z.string().trim().max(120).nullable().optional(),
  })
  .strip();

/** A search term or an account (screen name, with or without @). */
export const RecommendSourceBodySchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('keyword'),
      value: z.string().trim().min(2, 'search term is too short').max(40, 'search term is too long'),
      enabled: z.boolean().optional(),
    }),
    z.object({
      kind: z.literal('account'),
      value: z
        .string()
        .trim()
        .transform((v) => v.replace(/^@/, ''))
        .pipe(z.string().regex(/^[A-Za-z0-9_]{1,15}$/, 'not an X screen name')),
      enabled: z.boolean().optional(),
    }),
  ]);

export const AssignProjectItemBodySchema = z
  .object({
    itemId: z.number().int().positive(),
    role: ProjectRoleSchema.optional(),
    note: z.string().nullable().optional(),
  })
  .strip();

export const FetchTargetSchema = z
  .string()
  .trim()
  .min(1, 'url is required')
  .refine((raw) => /^\d{5,25}$/.test(raw) || isSafeHttpUrl(raw), {
    message: 'url must be a valid http:// or https:// URL (or numeric X status ID)',
  });

export const FetchBodySchema = z
  .object({
    url: FetchTargetSchema,
    mode: z.enum(['thread', 'post']).optional(),
    downloadMedia: z.boolean().optional(),
    allowFxTwitterFallback: z.boolean().optional(),
  })
  .strip();

export const RecordDecisionBodySchema = z
  .object({
    projectSlug: z.string().trim().min(1),
    title: z.string().trim().min(1),
    decision: z.string().trim().min(1),
    rationale: z.string().trim().min(1),
    evidenceIds: z.array(z.number().int().positive()).optional(),
    supersedesIds: z.array(z.number().int().positive()).optional(),
    tags: z.array(z.string()).optional(),
  })
  .strip();

export type CreateItemBody = z.infer<typeof CreateItemBodySchema>;
export type UpdateItemBody = z.infer<typeof UpdateItemBodySchema>;
export type LinkBody = z.infer<typeof LinkBodySchema>;
export type UpsertProjectBody = z.infer<typeof UpsertProjectBodySchema>;
export type AssignProjectItemBody = z.infer<typeof AssignProjectItemBodySchema>;
export type FetchBody = z.infer<typeof FetchBodySchema>;
