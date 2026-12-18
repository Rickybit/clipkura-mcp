import type { TagCount } from '../../../src/types';

/** Selectable tag chips with counts (the most used `limit` tags). */
export function TagChips({
  tags,
  limit,
  selectedTags,
  onToggleTag,
}: {
  tags: TagCount[];
  limit: number;
  selectedTags: string[];
  onToggleTag: (tag: string, from?: Element) => void;
}) {
  return (
    <>
      {tags.slice(0, limit).map((t) => (
        <button
          type="button"
          key={t.tag}
          className={`tag-chip ${selectedTags.includes(t.tag) ? 'selected' : ''}`}
          onClick={(e) => onToggleTag(t.tag, e.currentTarget)}
        >
          {t.tag}
          <span className="cnt">{t.count}</span>
        </button>
      ))}
    </>
  );
}
