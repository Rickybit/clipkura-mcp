import { Link2 } from 'lucide-react';
import type { VaultItem } from '../../../src/types';
import { kindLabel, onActivateKeyDown } from '../utils';

/** One item in the dense list view. */
export function ItemListRow({ item, onOpen }: { item: VaultItem; onOpen: (id: number) => void }) {
  return (
    <div
      className="list-row"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(item.id)}
      onKeyDown={onActivateKeyDown(() => onOpen(item.id))}
    >
      <span className={`kind-badge kind-${item.kind}`}>
        <span className="kind-dot" />
        {kindLabel(item.kind)}
      </span>
      <span className="mono list-row-id" style={{ color: 'var(--ink-tertiary)' }}>
        #{item.id}
      </span>
      <div className="list-row-title-wrap">
        <span className="list-row-title">{item.title}</span>
        {item.memo && <span className="list-row-memo">{item.memo}</span>}
      </div>
      <div className="list-row-right">
        {(item.projects || []).slice(0, 1).map((p) => (
          <span key={p.slug} className="proj-badge">
            {p.slug}
          </span>
        ))}
        {(item.linkCount ?? 0) > 0 && (
          <span className="row mono" style={{ gap: 3, color: 'var(--ink-subtle)' }}>
            <Link2 size={12} /> {item.linkCount}
          </span>
        )}
        <span className="mono" style={{ color: 'var(--ink-tertiary)' }}>
          {item.sourceDate || item.createdAt.slice(0, 10)}
        </span>
      </div>
    </div>
  );
}
