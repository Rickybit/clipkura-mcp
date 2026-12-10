/** vault:// resources: stats, projects, project briefs and items. */
import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildBrief } from '../services/brief.js';
import type { McpContext } from './context.js';

export function registerResources(server: McpServer, { repo, config }: McpContext): void {
  // --- Resources -------------------------------------------------------------

  server.registerResource(
    'vault-stats',
    'vault://stats',
    { title: 'Vault Statistics', mimeType: 'application/json' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(repo.getStats(), null, 2) }],
    })
  );

  server.registerResource(
    'vault-projects',
    'vault://projects',
    { title: 'All Projects', mimeType: 'application/json' },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(repo.listProjects(), null, 2) }],
    })
  );

  server.registerResource(
    'project-brief',
    new ResourceTemplate('vault://project/{slug}/brief', {
      list: async () => ({
        resources: repo.listProjects().map((p) => ({
          uri: `vault://project/${p.slug}/brief`,
          name: `${p.name} Context Brief`,
          mimeType: 'text/markdown',
        })),
      }),
    }),
    { title: 'Project Context Brief', mimeType: 'text/markdown' },
    async (uri, { slug }) => {
      const brief = buildBrief(repo, String(slug), { decisionStaleDays: config.briefDecisionStaleDays });
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: brief ? brief.pack.markdown : `Project "${slug}" not found.`,
          },
        ],
      };
    }
  );

  server.registerResource(
    'vault-item',
    new ResourceTemplate('vault://item/{id}', { list: undefined }),
    { title: 'Vault Item Detail', mimeType: 'application/json' },
    async (uri, { id }) => {
      const detail = repo.getItemById(Number(id));
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: detail ? JSON.stringify(detail, null, 2) : JSON.stringify({ error: 'Not found' }),
          },
        ],
      };
    }
  );
}
