import { Link2 } from 'lucide-react';
import type { VaultItem } from '../../../src/types';
import { bodyAfterTitle, kindLabel, onActivateKeyDown, titleWithoutAuthor } from '../utils';
import { VaultImage } from './VaultImage';
import { VideoBadge } from './VaultVideo';

/** One item in the card grid; its tags filter the list without opening the item. */
export function ItemCard({
  item,
  onOpen,
  onToggleTag,
}: {
  item: VaultItem;
  onOpen: (id: number) => void;
  onToggleTag: (tag: string) => void;
}) {
  const title = titleWithoutAuthor(item);
  // A search snippet is shown as it is: it was cut around the match.
  const excerpt = item.snippet || bodyAfterTitle(title, item.body);

  return (
    <article
      className="item-card"
      role="button"
      tabIndex={0}
      onClick={() => onOpen(item.id)}
      onKeyDown={onActivateKeyDown(() => onOpen(item.id))}
    >
      <div className="card-meta-top">
        <div className="row" style={{ gap: 7, minWidth: 0 }}>
          <span className={`kind-badge kind-${item.kind}`}>
            <span className="kind-dot" />
            {kindLabel(item.kind)}
          </span>
          <span className="mono" style={{ color: 'var(--ink-tertiary)' }}>
            #{item.id}
          </span>
          {item.author && (
            <span
              style={{
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {item.author}
            </span>
          )}
        </div>
        <div className="row mono" style={{ gap: 8, flexShrink: 0 }}>
          {(item.linkCount ?? 0) > 0 && (
            <span title="紐づくアイテム数" className="row" style={{ gap: 3 }}>
              <Link2 size={11} /> {item.linkCount}
            </span>
          )}
          <span style={{ color: 'var(--ink-tertiary)' }}>
            {item.sourceDate || item.createdAt.slice(0, 10)}
          </span>
        </div>
      </div>

      {item.images && item.images.length > 0 && (
        <div className="card-thumb">
          <VaultImage src={item.images[0].url} alt="" />
          {item.images[0].video && <VideoBadge video={item.images[0].video} />}
          {item.images.length > 1 && <span className="card-thumb-count mono">+{item.images.length - 1}</span>}
        </div>
      )}

      <h3 className="card-title">{title}</h3>

      {item.memo && <div className="card-memo">{item.memo}</div>}

      {excerpt && (
        <p className="card-excerpt">
          {!item.snippet && excerpt.length > 360 ? `${excerpt.slice(0, 360)}…` : excerpt}
        </p>
      )}

      <div className="card-footer">
        <div className="mini-tags">
          {(item.projects || []).slice(0, 2).map((p) => (
            <span key={p.slug} className="proj-badge">
              {p.slug}
            </span>
          ))}
          {item.tags.slice(0, 4).map((t) => (
            <button
              type="button"
              key={t}
              className="mini-tag"
              onClick={(e) => {
                e.stopPropagation();
                onToggleTag(t);
              }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {t}
            </button>
          ))}
          {item.tags.length > 4 && <span className="mini-tag mono">+{item.tags.length - 4}</span>}
        </div>
      </div>
    </article>
  );
}
