/** Projects, item assignment and the project brief. */
import type { Hono } from 'hono';
import { buildBrief } from '../../services/brief.js';
import type { ProjectItemRole, ProjectStatus } from '../../types.js';
import {
  AssignProjectItemBodySchema,
  ProjectRoleSchema,
  UpsertProjectBodySchema,
} from '../../validation/schemas.js';
import {
  MAX_JSON_BODY_BYTES,
  parseBodyWithSchema,
  parseOptionalBoolQuery,
  parsePositiveIntParam,
} from '../http.js';
import type { RouteContext } from './context.js';

/** How long saving a project waits for its icon to be picked from the name; a slower pick lands at the next refresh. */
const ICON_WAIT_MS = 4000;

export function registerProjectsRoutes(app: Hono, { repo, config, deps }: RouteContext): void {
  // --- Projects --------------------------------------------------------------
  app.get('/api/projects', (c) => {
    return c.json({ projects: repo.listProjects() });
  });

  app.post('/api/projects', async (c) => {
    const body = await parseBodyWithSchema(c, UpsertProjectBodySchema, MAX_JSON_BODY_BYTES);
    let project = repo.upsertProject({
      slug: body.slug,
      name: body.name,
      description: body.description,
      goal: body.goal,
      constraints: body.constraints,
      status: body.status as ProjectStatus | undefined,
    });
    if (body.icon !== undefined) project = repo.projects.setProjectIcon(project.slug, body.icon) ?? project;
    if (project.icon === null && deps.embeddingWorker) {
      await deps.embeddingWorker.pickProjectIcons(ICON_WAIT_MS);
      project = repo.projects.findProject(project.slug) ?? project;
    }
    return c.json(project, 201);
  });

  app.get('/api/projects/:slug', (c) => {
    const detail = repo.getProject(c.req.param('slug'));
    if (!detail) return c.json({ error: 'Not found' }, 404);
    return c.json(detail);
  });

  app.delete('/api/projects/:slug', (c) => {
    const ok = repo.deleteProject(c.req.param('slug'));
    if (!ok) return c.json({ error: 'Not found' }, 404);
    return c.json({ ok: true });
  });

  app.post('/api/projects/:slug/items', async (c) => {
    const slug = c.req.param('slug');
    const body = await parseBodyWithSchema(c, AssignProjectItemBodySchema, MAX_JSON_BODY_BYTES);
    const ok = repo.assignItemToProject(
      slug,
      body.itemId,
      (body.role ?? 'reference') as ProjectItemRole,
      body.note ?? null
    );
    if (!ok) return c.json({ error: 'Project or item not found' }, 404);
    return c.json({ ok: true, project: repo.getProject(slug) });
  });

  app.delete('/api/projects/:slug/items/:itemId', (c) => {
    const slug = c.req.param('slug');
    const itemId = parsePositiveIntParam(c.req.param('itemId'));
    if (itemId === null) return c.json({ error: 'Invalid itemId' }, 400);
    const ok = repo.removeItemFromProject(slug, itemId);
    return c.json({ ok });
  });

  app.get('/api/projects/:slug/brief', (c) => {
    const slug = c.req.param('slug');
    const focus = c.req.query('focus') || undefined;
    const maxItems = Number.parseInt(c.req.query('maxItems') || '30', 10) || 30;
    const maxBodyCharsRaw = c.req.query('maxBodyChars');
    const maxBodyChars = maxBodyCharsRaw ? Number.parseInt(maxBodyCharsRaw, 10) || undefined : undefined;
    const maxTotalCharsRaw = c.req.query('maxTotalChars');
    const maxTotalChars = maxTotalCharsRaw ? Number.parseInt(maxTotalCharsRaw, 10) || undefined : undefined;
    const includeArchived = parseOptionalBoolQuery(c.req.query('includeArchived'));
    const includeDone = parseOptionalBoolQuery(c.req.query('includeDone'));
    const includeLinkedSources = parseOptionalBoolQuery(c.req.query('includeLinkedSources'));
    const includeUnassignedCandidates = parseOptionalBoolQuery(c.req.query('includeUnassignedCandidates'));
    const rolesRaw = c.req.query('roles');
    let roles: ProjectItemRole[] | undefined;
    if (rolesRaw) {
      roles = [];
      for (const r of rolesRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const parsed = ProjectRoleSchema.safeParse(r);
        if (!parsed.success) return c.json({ error: `Invalid role: ${r}` }, 400);
        roles.push(parsed.data);
      }
    }

    const format = (c.req.query('format') || 'json').toLowerCase();
    const brief = buildBrief(repo, slug, {
      decisionStaleDays: config.briefDecisionStaleDays,
      focus,
      roles,
      maxItems,
      maxBodyChars,
      maxTotalChars,
      includeArchived,
      includeDone,
      includeLinkedSources,
      includeUnassignedCandidates,
    });
    if (!brief) return c.json({ error: 'Project not found' }, 404);
    const { pack } = brief;
    if (format === 'markdown' || format === 'md') {
      return c.text(pack.markdown, 200, { 'content-type': 'text/markdown; charset=utf-8' });
    }
    return c.json(pack);
  });
}
