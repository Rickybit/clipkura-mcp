import { isSafeHttpUrl } from '../core/url.js';
import type { VaultRepository } from '../db/vault.js';
import type { ItemKind, ProjectItemRole, VaultItem } from '../types.js';

/**
 * A share: a read-only selection of the vault (one project, or the items
 * carrying some tags) turned into a page that can be handed to someone else.
 * Only what is listed here ever leaves the vault; the options decide whether
 * bodies and private memos are part of it.
 */
export type ShareSource = { type: 'project'; slug: string } | { type: 'tags'; tags: string[] };

export interface ShareOptions {
  /** Body of your own ideas (kind "idea"). Default true. */
  includeIdeaBody?: boolean;
  /**
   * Body of fetched posts and articles: someone else's text, so off by
   * default (the link and the summary are shared instead).
   */
  includeImportedBody?: boolean;
  /** Your memos and the notes on project assignments. Default false. */
  includeMemo?: boolean;
  /** Page title; defaults to the project name or the tags. */
  title?: string;
  /** A few words from you, shown at the top of the page. */
  note?: string;
}

export interface ShareItem {
  kind: ItemKind;
  title: string;
  /** http(s) only; anything else is dropped. */
  url: string | null;
  author: string | null;
  sourceDate: string | null;
  /** AI summary, when the item has one. */
  summary: string | null;
  tags: string[];
  body: string | null;
  /** True when a fetched body was cut to IMPORTED_BODY_MAX_CHARS. */
  bodyTruncated: boolean;
  memo: string | null;
}

export interface ShareSection {
  /** Project role, or null for a flat list (tag shares). */
  role: ProjectItemRole | null;
  label: string | null;
  items: ShareItem[];
}

export interface ShareBundle {
  version: 1;
  title: string;
  note: string | null;
  source:
    | { type: 'project'; slug: string; name: string; description: string | null; goal: string | null }
    | { type: 'tags'; tags: string[] };
  generatedAt: string;
  itemCount: number;
  sections: ShareSection[];
}

export const MAX_SHARE_ITEMS = 300;
export const IMPORTED_BODY_MAX_CHARS = 2000;
export const MAX_SHARE_TAGS = 5;

/** Reader-facing role names, in the order a project page lists them. */
export const SHARE_ROLE_SECTIONS: Array<{ role: ProjectItemRole; label: string }> = [
  { role: 'decision', label: '決定事項' },
  { role: 'architecture', label: 'アーキテクチャ・構成' },
  { role: 'ui_design', label: 'UI・デザイン' },
  { role: 'model_tool', label: 'モデル・ライブラリ・ツール' },
  { role: 'idea', label: 'アイデア' },
  { role: 'todo', label: '試すこと' },
  { role: 'reference', label: '参考資料' },
];

export type BuildShareResult =
  | { status: 'ok'; bundle: ShareBundle }
  | { status: 'not_found'; message: string }
  | { status: 'empty'; message: string }
  | { status: 'too_many'; message: string };

export function buildShareBundle(
  repo: VaultRepository,
  source: ShareSource,
  options: ShareOptions = {},
  now: Date = new Date()
): BuildShareResult {
  const opts = {
    includeIdeaBody: options.includeIdeaBody ?? true,
    includeImportedBody: options.includeImportedBody ?? false,
    includeMemo: options.includeMemo ?? false,
  };
  const note = options.note?.trim() || null;

  if (source.type === 'project') {
    const project = repo.getProject(source.slug);
    if (!project) return { status: 'not_found', message: `Project not found: ${source.slug}` };
    const entries = project.items.filter((e) => e.item.status !== 'archived' && !isSuperseded(repo, e.item.id));
    if (entries.length === 0) return { status: 'empty', message: 'このプロジェクトには共有できるアイテムがありません' };
    if (entries.length > MAX_SHARE_ITEMS) return tooMany(entries.length);

    const summaries = repo.enrichment.getSummaries(entries.map((e) => e.item.id));
    const sections: ShareSection[] = [];
    for (const { role, label } of SHARE_ROLE_SECTIONS) {
      const inRole = entries
        .filter((e) => e.role === role)
        .sort((a, b) => sortKey(b.item).localeCompare(sortKey(a.item)));
      if (inRole.length === 0) continue;
      sections.push({
        role,
        label,
        items: inRole.map((e) =>
          toShareItem(e.item, summaries.get(e.item.id) ?? null, opts, opts.includeMemo ? e.note : null)
        ),
      });
    }
    return {
      status: 'ok',
      bundle: {
        version: 1,
        title: options.title?.trim() || project.name,
        note,
        source: {
          type: 'project',
          slug: project.slug,
          name: project.name,
          description: project.description?.trim() || null,
          goal: project.goal?.trim() || null,
        },
        generatedAt: now.toISOString(),
        itemCount: entries.length,
        sections,
      },
    };
  }

  const tags = normalizeTags(source.tags);
  if (tags.length === 0) return { status: 'empty', message: 'タグを1つ以上選んでください' };
  const items = listItemsWithTags(repo, tags).filter((i) => i.status !== 'archived');
  if (items.length === 0) return { status: 'empty', message: 'このタグのアイテムはありません' };
  if (items.length > MAX_SHARE_ITEMS) return tooMany(items.length);
  const summaries = repo.enrichment.getSummaries(items.map((i) => i.id));
  return {
    status: 'ok',
    bundle: {
      version: 1,
      title: options.title?.trim() || tags.map((t) => `#${t}`).join(' '),
      note,
      source: { type: 'tags', tags },
      generatedAt: now.toISOString(),
      itemCount: items.length,
      sections: [
        {
          role: null,
          label: null,
          items: items.map((i) => toShareItem(i, summaries.get(i.id) ?? null, opts, null)),
        },
      ],
    },
  };
}

function toShareItem(
  item: VaultItem,
  summary: string | null,
  opts: { includeIdeaBody: boolean; includeImportedBody: boolean; includeMemo: boolean },
  assignmentNote: string | null
): ShareItem {
  const isIdea = item.kind === 'idea';
  let body: string | null = null;
  let bodyTruncated = false;
  const rawBody = item.body?.trim() ?? '';
  if (rawBody && (isIdea ? opts.includeIdeaBody : opts.includeImportedBody)) {
    if (!isIdea && rawBody.length > IMPORTED_BODY_MAX_CHARS) {
      body = `${rawBody.slice(0, IMPORTED_BODY_MAX_CHARS).trimEnd()}…`;
      bodyTruncated = true;
    } else {
      body = rawBody;
    }
  }
  const memoParts = opts.includeMemo ? [item.memo?.trim(), assignmentNote?.trim()].filter(Boolean) : [];
  return {
    kind: item.kind,
    title: item.title,
    url: item.url && isSafeHttpUrl(item.url) ? item.url : null,
    author: item.author?.trim() || null,
    sourceDate: item.sourceDate ?? null,
    summary: summary?.trim() || null,
    tags: [...item.tags],
    body,
    bodyTruncated,
    memo: memoParts.length > 0 ? memoParts.join('\n\n') : null,
  };
}

/** Superseded decisions are history, not knowledge to hand on (the brief skips them too). */
function isSuperseded(repo: VaultRepository, itemId: number): boolean {
  const detail = repo.getItemById(itemId);
  return Boolean(
    detail?.links.some((l) => l.direction === 'incoming' && l.relation === 'supersedes')
  );
}

function listItemsWithTags(repo: VaultRepository, tags: string[]): VaultItem[] {
  const out: VaultItem[] = [];
  for (let offset = 0; offset <= MAX_SHARE_ITEMS; offset += 200) {
    const page = repo.searchItems({ tags, sort: 'newest', limit: 200, offset });
    out.push(...page.items);
    if (page.items.length < 200 || out.length >= page.total) break;
  }
  return out;
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#/, '');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out.slice(0, MAX_SHARE_TAGS);
}

function sortKey(item: VaultItem): string {
  return item.sourceDate || item.createdAt;
}

function tooMany(count: number): BuildShareResult {
  return {
    status: 'too_many',
    message: `アイテムが多すぎます（${count} 件、上限 ${MAX_SHARE_ITEMS} 件）。タグを足して絞り込んでください`,
  };
}
