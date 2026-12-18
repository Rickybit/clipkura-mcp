/** Projects, assignments, decisions (ADR) and the project context brief. */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { buildBrief } from '../../services/brief.js';
import type { ProjectItemRole, ProjectStatus } from '../../types.js';
import { ProjectRoleSchema, ProjectStatusSchema } from '../../validation/schemas.js';
import type { McpContext } from '../context.js';

export function registerProjectTools(server: McpServer, { repo, config }: McpContext): void {
  // 9. List projects
  server.registerTool(
    'vault_list_projects',
    {
      title: 'List Projects',
      description:
        'Lists all projects in ClipKura with goals, constraints, and item counts by role. origin is "user" for the user\'s own projects and "ai" for those the AI groups from saved items.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {},
    },
    async () => {
      const projects = repo.listProjects();
      return { content: [{ type: 'text', text: JSON.stringify(projects, null, 2) }] };
    }
  );

  // 10. Upsert project
  server.registerTool(
    'vault_upsert_project',
    {
      title: 'Create or Update Project',
      description: 'Creates or updates a project with goal, constraints, description, and status.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        slug: z.string().trim().min(1).optional().describe('URL-safe slug (e.g. keyboard, garden-log)'),
        name: z.string().trim().min(1),
        description: z.string().optional(),
        goal: z.string().optional(),
        constraints: z.string().optional(),
        status: ProjectStatusSchema.optional(),
      },
    },
    async (args) => {
      const project = repo.upsertProject({
        slug: args.slug,
        name: args.name,
        description: args.description,
        goal: args.goal,
        constraints: args.constraints,
        status: args.status as ProjectStatus | undefined,
      });
      return { content: [{ type: 'text', text: JSON.stringify(project, null, 2) }] };
    }
  );

  // 11. Assign item to project
  server.registerTool(
    'vault_assign_to_project',
    {
      title: 'Assign Item to Project',
      description:
        'Attaches a vault item to a project with a specific role (idea, reference, architecture, ui_design, model_tool, decision, todo).',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectSlug: z.string().trim().min(1),
        itemId: z.number().int().positive(),
        role: ProjectRoleSchema.optional(),
        note: z.string().nullable().optional(),
      },
    },
    async ({ projectSlug, itemId, role, note }) => {
      const ok = repo.assignItemToProject(projectSlug, itemId, (role ?? 'reference') as ProjectItemRole, note ?? null);
      if (!ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Project "${projectSlug}" or item #${itemId} not found.` }],
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, projectSlug, itemId, role: role ?? 'reference' }) }],
      };
    }
  );

  // 12. Remove item from project
  server.registerTool(
    'vault_remove_from_project',
    {
      title: 'Remove Item from Project',
      description: 'Detaches a vault item from a project without deleting the item itself.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectSlug: z.string().trim().min(1),
        itemId: z.number().int().positive(),
      },
    },
    async ({ projectSlug, itemId }) => {
      const ok = repo.removeItemFromProject(projectSlug, itemId);
      if (!ok) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Assignment for item #${itemId} in project "${projectSlug}" not found.`,
            },
          ],
        };
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, projectSlug, itemId }) }],
      };
    }
  );

  // 13. Record Decision (ADR tool)
  server.registerTool(
    'vault_record_decision',
    {
      title: 'Record Project Decision (ADR)',
      description:
        'Records an architectural or design decision (ADR) pinned at the top of a project context brief, with optional evidence item links and supersedes links to retire older decisions.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: {
        projectSlug: z.string().trim().min(1).describe('Target project slug'),
        title: z.string().trim().min(1).describe('Short decision title'),
        decision: z.string().trim().min(1).describe('What was decided'),
        rationale: z.string().trim().min(1).describe('Why this decision was made (trade-offs, constraints)'),
        evidenceIds: z
          .array(z.number().int().positive())
          .optional()
          .describe('Optional vault item IDs supporting this decision'),
        supersedesIds: z
          .array(z.number().int().positive())
          .optional()
          .describe('Optional older vault item IDs superseded by this decision'),
        tags: z.array(z.string()).optional().describe('Optional extra tags (決定事項 and ADR are added automatically)'),
      },
    },
    async (args) => {
      try {
        const missingIds: number[] = [];
        for (const id of [...(args.evidenceIds ?? []), ...(args.supersedesIds ?? [])]) {
          if (!repo.getItemById(id) && !missingIds.includes(id)) {
            missingIds.push(id);
          }
        }
        if (missingIds.length > 0) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `Cannot record decision: referenced item(s) not found: ${missingIds.map((i) => `#${i}`).join(', ')}.`,
              },
            ],
          };
        }

        const created = repo.recordDecision({
          projectSlug: args.projectSlug,
          title: args.title,
          decision: args.decision,
          rationale: args.rationale,
          evidenceIds: args.evidenceIds,
          supersedesIds: args.supersedesIds,
          tags: args.tags,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify({ status: 'recorded', item: created }, null, 2) }],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: `Failed to record decision: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
        };
      }
    }
  );

  // 14. Project Context Pack (KEY tool for high-precision AI agent deliverables)
  server.registerTool(
    'vault_get_project_context',
    {
      title: 'Get Project Context Brief for AI Deliverables',
      description:
        'Compiles a structured, injection-fenced Project Context Brief (Markdown + metadata) combining project goal, constraints, pinned decisions, focus-ranked architecture/UI/model references, linked source tweets/articles, omitted item IDs, and unassigned vault candidates. Call this BEFORE designing, coding, or planning deliverables for a project.',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: {
        projectSlug: z.string().trim().min(1).describe('Project slug (use vault_list_projects to discover available slugs)'),
        focus: z
          .string()
          .optional()
          .describe(
            'Optional natural-language Japanese/English task focus to rank relevant items (e.g. "キーマップのレイヤー切り替えを実装したい", "水やり 通知")'
          ),
        roles: z.array(ProjectRoleSchema).optional().describe('Optional filter by project item roles'),
        includeLinkedSources: z
          .boolean()
          .optional()
          .describe('Also include source tweets/articles linked from project ideas (default true)'),
        maxItems: z.number().int().min(1).max(100).optional().describe('Maximum items to include (default 25)'),
        maxBodyChars: z
          .number()
          .int()
          .min(150)
          .max(8000)
          .optional()
          .describe('Per-item body character limit before explicit truncation marker (default 1200)'),
        maxTotalChars: z
          .number()
          .int()
          .min(1000)
          .max(200000)
          .optional()
          .describe('Total brief character budget (default 24000)'),
        includeArchived: z.boolean().optional().describe('Include archived items (default false)'),
        includeDone: z.boolean().optional().describe('Include done items (default false)'),
        includeUnassignedCandidates: z
          .boolean()
          .optional()
          .describe('Surface up to 5 relevant unassigned vault items (default true)'),
      },
    },
    async ({
      projectSlug,
      focus,
      roles,
      includeLinkedSources,
      maxItems,
      maxBodyChars,
      maxTotalChars,
      includeArchived,
      includeDone,
      includeUnassignedCandidates,
    }) => {
      const brief = buildBrief(repo, projectSlug, {
        decisionStaleDays: config.briefDecisionStaleDays,
        focus,
        roles: roles as ProjectItemRole[] | undefined,
        includeLinkedSources: includeLinkedSources ?? true,
        maxItems: maxItems ?? 25,
        maxBodyChars,
        maxTotalChars,
        includeArchived,
        includeDone,
        includeUnassignedCandidates,
      });
      if (!brief) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Project "${projectSlug}" not found.` }],
        };
      }
      return {
        content: [
          { type: 'text', text: brief.pack.markdown },
          { type: 'text', text: JSON.stringify(brief.summary, null, 2) },
        ],
      };
    }
  );
}
