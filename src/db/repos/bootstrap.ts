import { compilePresets, type CompiledPresets } from '../../presets/match.js';
import type { VaultPresets } from '../../presets/types.js';
import type { RawItemRow } from '../rows.js';
import { BaseRepository } from './base.js';
import type { VaultDb } from '../connection.js';
import type { ProjectRepository } from './projects.js';

/** Creates the preset projects and assigns matching items (used by seeding/import). */
export class ProjectBootstrapper extends BaseRepository {
  private readonly presets: CompiledPresets;

  constructor(
    db: VaultDb,
    private readonly projects: ProjectRepository,
    presets: VaultPresets,
  ) {
    super(db);
    this.presets = compilePresets(presets);
  }

  bootstrapProjectsFromTags(): number {
    // Load ALL items directly from DB (no 200-item cap!)
    const rows = this.db.prepare('SELECT * FROM items ORDER BY id ASC').all() as unknown as RawItemRow[];
    const allItems = this.hydrateItems(rows.map((r) => this.mapItemRow(r)));
    let projectsCreated = 0;

    this.withTransaction(() => {
      const checkAssigned = this.db.prepare(
        `SELECT 1 FROM project_items pi
         JOIN projects p ON p.id = pi.project_id
         WHERE p.slug = ? AND pi.item_id = ?
         LIMIT 1`
      );

      for (const { preset, matches } of this.presets.projects) {
        const existed = this.db.prepare('SELECT id FROM projects WHERE slug = ?').get(preset.slug);
        if (!existed) {
          this.projects.upsertProject({
            slug: preset.slug,
            name: preset.name,
            description: preset.description,
            goal: preset.goal,
            constraints: preset.constraints,
            status: 'active',
          });
          projectsCreated += 1;
        }

        for (const item of allItems) {
          if (!matches(item)) continue;
          if (checkAssigned.get(preset.slug, item.id)) continue;

          const role = this.presets.inferRole(item);
          this.projects.assignItemToProjectInternal(preset.slug, item.id, role, item.memo);
        }
      }
    });

    return projectsCreated;
  }
}
