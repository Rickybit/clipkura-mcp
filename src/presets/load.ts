/**
 * Loading presets from a JSON file (data/presets.json by default). The file is
 * optional; each top-level section it defines replaces the built-in one, and
 * the sections it leaves out keep the defaults. A file that exists but is
 * invalid is an error, so a typo never silently falls back to the defaults.
 */
import fs from 'node:fs';
import { z } from 'zod';
import { ItemKindSchema, ProjectRoleSchema } from '../validation/schemas.js';
import { DEFAULT_PRESETS } from './defaults.js';
import type { VaultPresets } from './types.js';

const TextPatternSchema = z
  .object({
    pattern: z.string().min(1),
    flags: z
      .string()
      .regex(/^[imsu]*$/, 'flags may only use i, m, s, u (g and y make test() stateful)')
      .optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    try {
      new RegExp(p.pattern, p.flags ?? '');
    } catch (err) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `invalid regular expression: ${(err as Error).message}` });
    }
  });

const ProjectPresetSchema = z
  .object({
    slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'slug must be lowercase letters, digits and hyphens'),
    name: z.string().trim().min(1),
    description: z.string().default(''),
    goal: z.string().default(''),
    constraints: z.string().default(''),
    matchTags: z.array(z.string().trim().min(1)).default([]),
    matchMemo: TextPatternSchema.optional(),
  })
  .strict();

const RoleRuleSchema = z
  .object({
    role: ProjectRoleSchema,
    kinds: z.array(ItemKindSchema).optional(),
    tags: z.array(z.string().trim().min(1)).optional(),
    memo: TextPatternSchema.optional(),
  })
  .strict()
  .refine((r) => (r.kinds?.length ?? 0) + (r.tags?.length ?? 0) > 0 || r.memo !== undefined, {
    message: 'a role rule needs at least one of kinds, tags or memo',
  });

const TagRuleSchema = z
  .object({
    tag: z.string().trim().min(1),
    match: TextPatternSchema,
  })
  .strict();

export const PresetsFileSchema = z
  .object({
    $schema: z.string().optional(),
    projects: z
      .array(ProjectPresetSchema)
      .superRefine((projects, ctx) => {
        const seen = new Set<string>();
        projects.forEach((p, i) => {
          if (seen.has(p.slug)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i, 'slug'], message: `duplicate slug "${p.slug}"` });
          }
          seen.add(p.slug);
        });
      })
      .optional(),
    roleRules: z.array(RoleRuleSchema).optional(),
    defaultRole: ProjectRoleSchema.optional(),
    tweetTagRules: z.array(TagRuleSchema).optional(),
  })
  .strict();

/** Validates parsed JSON and fills the sections it leaves out from the defaults. */
export function parsePresets(raw: unknown, source = 'presets'): VaultPresets {
  const parsed = PresetsFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`Invalid ${source}:\n${issues}`);
  }
  const file = parsed.data;
  return {
    projects: file.projects ?? DEFAULT_PRESETS.projects,
    roleRules: file.roleRules ?? DEFAULT_PRESETS.roleRules,
    defaultRole: file.defaultRole ?? DEFAULT_PRESETS.defaultRole,
    tweetTagRules: file.tweetTagRules ?? DEFAULT_PRESETS.tweetTagRules,
  };
}

/** Reads and validates a presets file that must exist. */
export function loadPresetsFile(filePath: string): VaultPresets {
  let text: string;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read presets file ${filePath}: ${(err as Error).message}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Presets file ${filePath} is not valid JSON: ${(err as Error).message}`);
  }
  return parsePresets(raw, `presets file ${filePath}`);
}

/** The presets to run with: the file if it exists, otherwise the built-in defaults. */
export function loadPresets(filePath: string): VaultPresets {
  return fs.existsSync(filePath) ? loadPresetsFile(filePath) : DEFAULT_PRESETS;
}
