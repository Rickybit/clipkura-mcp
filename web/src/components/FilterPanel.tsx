import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react';
import { useFold } from '../hooks/useFold';
import type { ItemSearch } from '../hooks/useItemSearch';
import type { Project, TagCount } from '../../../src/types';
import { KIND_LABELS } from '../labels';
import { splitProjects } from '../projectLists';
import { TagChips } from './TagChips';

const OPEN_KEY = 'clipkura_filters_open';

/**
 * The vault's filters on a narrow screen, folded behind one line like today's picks. `children` are the filters that a
 * wide screen has in a row; the projects and tags are in its sidebar.
 */
export function FilterPanel({
  search,
  tags,
  projects,
  onToggleTag,
  aside,
  children,
}: {
  search: ItemSearch;
  tags: TagCount[];
  projects: Project[];
  onToggleTag: (tag: string) => void;
  /** Right side of the line, also while folded. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN_KEY) === '1');
  const [tagsOpen, setTagsOpen] = useState(false);
  const fold = useFold(open);
  const tagsFold = useFold(tagsOpen);
  const { selectedTags, selectedProject, kind, statusFilter, hasMemoOnly } = search;
  const { mine, ai } = splitProjects(projects);

  const toggle = () => {
    localStorage.setItem(OPEN_KEY, open ? '0' : '1');
    setOpen(!open);
  };

  // What is on, while its button or menu is folded away. The project and the tags have their own chips below.
  const on = open ? '' : [kind && KIND_LABELS[kind], statusFilter, hasMemoOnly && 'メモあり'].filter(Boolean).join('・');

  const projectOption = (p: Project) => (
    <option key={p.slug} value={p.slug}>
      {p.name} ({p.itemCount ?? 0})
    </option>
  );

  return (
    <section className="filter-panel" aria-label="絞り込み">
      <div className="rec-head">
        <button type="button" className="rec-title" onClick={toggle} aria-expanded={open}>
          絞り込み
          {on && <span className="filter-on">{on}</span>}
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
        {aside && <div className="rec-meta">{aside}</div>}
      </div>

      {fold.shown && (
        <div className="filter-body" ref={fold.ref} inert={!open}>
          <div className="filter-group">
            <select
              className="select-input"
              aria-label="プロジェクトで絞り込み"
              style={{ flex: 1, minWidth: 0 }}
              value={selectedProject}
              onChange={(e) => search.setSelectedProject(e.target.value)}
            >
              <option value="">すべてのプロジェクト</option>
              {mine.map(projectOption)}
              {ai.length > 0 && <optgroup label="AIのプロジェクト">{ai.map(projectOption)}</optgroup>}
            </select>
            <button
              type="button"
              className={`btn btn-sm ${selectedTags.length > 0 ? 'btn-primary' : ''}`}
              onClick={() => setTagsOpen((v) => !v)}
              aria-expanded={tagsOpen}
            >
              <SlidersHorizontal size={13} />
              タグ{selectedTags.length > 0 ? ` (${selectedTags.length})` : ''}
              {tagsOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>
          </div>
          {tagsFold.shown && (
            <div className="filter-tags" ref={tagsFold.ref} inert={!tagsOpen}>
              <div className="tag-cloud">
                <TagChips tags={tags} limit={30} selectedTags={selectedTags} onToggleTag={onToggleTag} />
              </div>
            </div>
          )}
          <div className="filter-group">{children}</div>
        </div>
      )}
    </section>
  );
}
