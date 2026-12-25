import type { Project, ProjectItemRole } from '../../../src/types';
import { ROLE_SECTION_LABELS } from '../labels';
import { onActivateKeyDown } from '../utils';

/** A project in the grid of the projects tab: slug, item count, name, description and the count of each role. */
export function ProjectCard({ project: p, onOpen }: { project: Project; onOpen: (slug: string) => void }) {
  return (
    <div
      className="project-card"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(p.slug)}
      onKeyDown={onActivateKeyDown(() => onOpen(p.slug))}
    >
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="proj-badge">{p.slug}</span>
        <span className="mono" style={{ fontSize: 'var(--text-caption)', color: 'var(--ink-tertiary)' }}>
          {p.itemCount ?? 0} items
        </span>
      </div>
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)', letterSpacing: '-0.015em' }}>{p.name}</h3>
      {p.description && <p style={{ margin: 0, fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>{p.description}</p>}
      <div className="mini-tags" style={{ marginTop: 'auto' }}>
        {Object.entries(p.roleCounts || {}).map(([role, cnt]) => (
          <span key={role} className="mini-tag">
            {ROLE_SECTION_LABELS[role as ProjectItemRole] || role}: {cnt}
          </span>
        ))}
      </div>
    </div>
  );
}
