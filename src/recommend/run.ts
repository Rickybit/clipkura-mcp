/**
 * One recommendation run:
 *
 *   1. sources   search terms (made by the AI from the vault about once a week,
 *                or from frequent tags without AI) and followed accounts
 *                (authors with several posts in the vault, plus any added);
 *   2. collect   Yahoo! リアルタイム検索, popular posts of about the last day;
 *   3. filter    no replies, nothing already in the vault or picked before,
 *                a likes floor for search-term posts;
 *   4. score     closeness to the vault (no API), likes, followed accounts,
 *                minus closeness to dismissed picks; keep a shortlist;
 *   5. pick      the AI picks a few with reasons (one "explore" pick a bit
 *                outside the vault); without AI, or if the call fails, the
 *                best scores are taken instead.
 *
 * The run is recorded in recommendation_runs; the picks replace the previous
 * batch's undecided ones.
 */
import type { ChatFn } from '../enrichment/client.js';
import type { RecommendationDraft, VaultDocRow } from '../db/repos/recommendations.js';
import type { VaultRepository } from '../db/vault.js';
import type { RecommendAccountSource, RecommendSourceKind } from '../types.js';
import {
  buildKeywordMessages,
  buildPickMessages,
  cleanKeyword,
  MAX_KEYWORDS,
  parseKeywordOutput,
  parsePickOutput,
  type PromptPost,
  type VaultProfile,
} from './prompt.js';
import { closeness, SimilarityIndex, type Neighbor } from './similarity.js';
import { ACCOUNTS_PER_QUERY, buildAccountQuery, type XPostCandidate, type YahooSearchFn } from './yahoo.js';

/** Fewer vault items than this and there is nothing to learn from. */
export const MIN_VAULT_ITEMS = 3;
/** Search terms are made again after this long. */
export const KEYWORD_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 26 * 60 * 60 * 1000;
const MAX_ACCOUNTS = 60;
const SHORTLIST_BY_SCORE = 40;
const SHORTLIST_EXPLORE = 10;
const MAX_PER_AUTHOR = 2;
const MIN_TEXT_CHARS = 20;
const RELATED_MIN_SIMILARITY = 0.08;
const EXPLORE_MIN_CLOSENESS = 0.03;
const PAUSE_BETWEEN_QUERIES_MS = 1500;
const MAX_NOTE_CHARS = 300;

export const STATE_KEYWORDS_AT = 'keywords_generated_at';
export const STATE_KEYWORDS_BY = 'keywords_generated_by';

export interface RecommendDeps {
  search: YahooSearchFn;
  /** null: no AI (picks by score, search terms from tags). */
  chat: ChatFn | null;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
}

export interface RecommendOptions {
  trigger: 'schedule' | 'manual';
  count: number;
  minLikes: number;
  authorMinItems: number;
  /** Make the search terms again even if they are recent. */
  regenerateKeywords?: boolean;
}

export interface RecommendRunResult {
  runId: number;
  queryCount: number;
  candidateCount: number;
  picked: number;
  usedAi: boolean;
  /** Set when part of the run fell back (e.g. the AI call failed). */
  note: string | null;
}

export class NotEnoughVaultError extends Error {
  constructor(readonly count: number) {
    super(`the vault has only ${count} item(s); recommendations need at least ${MIN_VAULT_ITEMS}`);
  }
}

interface Candidate extends XPostCandidate {
  sourceKind: RecommendSourceKind;
  sourceValue: string;
  neighbors: Neighbor[];
  closeness: number;
  engagement: number;
  score: number;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function docText(d: VaultDocRow): string {
  const tags = d.tags.join(' ');
  return [d.title, `${tags} ${tags}`, d.summary ?? '', d.memo ?? '', d.body].join('\n');
}

export function buildProfile(repo: VaultRepository, docs: VaultDocRow[]): VaultProfile {
  return {
    tags: repo.listTags().slice(0, 25),
    projects: repo
      .listProjects()
      .filter((p) => p.status === 'active' || p.status === 'planning')
      .slice(0, 15)
      .map((p) => ({ name: p.name, goal: p.goal })),
    recent: docs.slice(0, 25).map((d) => (d.summary?.trim() ? `${d.title} — ${d.summary}` : d.title)),
    dismissed: repo.recommendations.listDismissed(15).map((d) => `@${d.author}: ${d.text}`),
  };
}

/** Followed accounts: authors with enough posts in the vault (unless switched off) and the ones the user added. */
export function resolveAccounts(repo: VaultRepository, minItems: number): RecommendAccountSource[] {
  const saved = repo.recommendations.countSavedAuthors();
  const savedCount = new Map(saved.map((s) => [s.handle.toLowerCase(), s.count]));
  const rows = new Map(repo.recommendations.listSources('account').map((r) => [r.value.toLowerCase(), r]));
  const out: RecommendAccountSource[] = [];
  for (const s of saved) {
    if (s.count < minItems) continue;
    const row = rows.get(s.handle.toLowerCase());
    rows.delete(s.handle.toLowerCase());
    out.push({ handle: s.handle, origin: row?.origin ?? 'auto', enabled: row ? row.enabled : true, savedCount: s.count });
  }
  for (const row of rows.values()) {
    if (row.origin !== 'manual') continue;
    out.push({ handle: row.value, origin: 'manual', enabled: row.enabled, savedCount: savedCount.get(row.value.toLowerCase()) ?? 0 });
  }
  return out;
}

/** Posts that are ads or campaigns, whatever they match. */
const AD_RE = /#\s?(pr|ad|ads|sponsored|広告|プロモーション)(?![\p{L}\p{N}_])|【\s?pr\s?】|\[\s?pr\s?\]|プレゼントキャンペーン|フォロー&(rt|リポスト)/iu;

export function looksLikeAd(text: string): boolean {
  return AD_RE.test(text.normalize('NFKC'));
}

/** Search terms from the most used tags, for runs without AI. */
export function keywordsFromTags(tags: Array<{ tag: string; count: number }>, excluded: string[]): string[] {
  const taken = new Set(excluded.map((e) => e.toLowerCase()));
  const out: string[] = [];
  for (const t of tags) {
    if (t.count < 2) continue;
    const k = cleanKeyword(t.tag);
    if (!k || taken.has(k.toLowerCase())) continue;
    taken.add(k.toLowerCase());
    out.push(k);
    if (out.length >= 6) break;
  }
  return out;
}

/**
 * Makes the auto search terms when there are none, they are older than a
 * week, or a refresh was asked for. Returns a note when the AI call failed
 * (the old terms, or tag terms, are used then).
 */
export async function refreshKeywords(
  repo: VaultRepository,
  deps: Pick<RecommendDeps, 'chat' | 'now' | 'log'>,
  profile: VaultProfile,
  force: boolean
): Promise<string | null> {
  const now = (deps.now ?? (() => new Date()))();
  const rows = repo.recommendations.listSources('keyword');
  const autoEnabled = rows.filter((r) => r.origin === 'auto' && r.enabled);
  const lastAt = repo.recommendations.getState(STATE_KEYWORDS_AT);
  const lastBy = repo.recommendations.getState(STATE_KEYWORDS_BY);
  const stale = !lastAt || now.getTime() - Date.parse(lastAt) > KEYWORD_REFRESH_MS;
  // Terms made from tags are replaced by AI terms as soon as the AI is available.
  const upgrade = deps.chat !== null && lastBy !== 'ai';
  if (!force && !stale && !upgrade) return null;

  // Switched-off terms are excluded; manual ones too, so the AI adds rather than repeats.
  const excluded = rows.filter((r) => !r.enabled || r.origin === 'manual').map((r) => r.value);
  let note: string | null = null;
  if (deps.chat) {
    try {
      const terms = parseKeywordOutput(await deps.chat(buildKeywordMessages({ profile, excluded })), excluded);
      if (terms.length > 0) {
        repo.recommendations.replaceAutoKeywords(terms.slice(0, MAX_KEYWORDS), now.toISOString());
        repo.recommendations.setState(STATE_KEYWORDS_AT, now.toISOString());
        repo.recommendations.setState(STATE_KEYWORDS_BY, 'ai');
        return null;
      }
      note = 'AI が検索語を作れませんでした';
    } catch (err) {
      note = `検索語の生成に失敗: ${message(err)}`;
      deps.log?.(`keywords: ${message(err)}`);
    }
    // Keep terms that already exist rather than falling back to tags.
    if (autoEnabled.length > 0) return note;
  }
  const terms = keywordsFromTags(profile.tags, excluded);
  if (terms.length > 0) {
    repo.recommendations.replaceAutoKeywords(terms, now.toISOString());
    repo.recommendations.setState(STATE_KEYWORDS_AT, now.toISOString());
    repo.recommendations.setState(STATE_KEYWORDS_BY, 'tags');
  }
  return note;
}

interface PlannedQuery {
  kind: RecommendSourceKind;
  /** The search term; for accounts, the handles in this query. */
  label: string;
  query: string;
}

export function planQueries(keywords: string[], accounts: string[]): PlannedQuery[] {
  const plan: PlannedQuery[] = keywords.map((k) => ({ kind: 'keyword', label: k, query: k }));
  const handles = accounts.slice(0, MAX_ACCOUNTS);
  for (let i = 0; i < handles.length; i += ACCOUNTS_PER_QUERY) {
    const chunk = handles.slice(i, i + ACCOUNTS_PER_QUERY);
    const query = buildAccountQuery(chunk);
    if (query) plan.push({ kind: 'account', label: chunk.join(','), query });
  }
  return plan;
}

function pickDeterministic(shortlist: Candidate[], count: number): Array<{ c: Candidate; slot: 'match' | 'explore' }> {
  const out: Array<{ c: Candidate; slot: 'match' | 'explore' }> = [];
  const authors = new Map<string, number>();
  const matchMax = count > 1 ? count - 1 : 1;
  for (const c of [...shortlist].sort((a, b) => b.score - a.score)) {
    if (out.length >= matchMax) break;
    const n = authors.get(c.author.toLowerCase()) ?? 0;
    if (n >= 1) continue;
    authors.set(c.author.toLowerCase(), n + 1);
    out.push({ c, slot: 'match' });
  }
  if (count > 1) {
    const explore = pickExplore(shortlist, out.map((o) => o.c));
    if (explore) out.push({ c: explore, slot: 'explore' });
  }
  return out;
}

/**
 * The most liked post among the ones less close to the vault than the median,
 * but not unrelated to it (zero closeness is noise, not discovery).
 */
function pickExplore(shortlist: Candidate[], picked: Candidate[]): Candidate | null {
  const takenIds = new Set(picked.map((c) => c.postId));
  const takenAuthors = new Set(picked.map((c) => c.author.toLowerCase()));
  const rest = shortlist.filter(
    (c) => !takenIds.has(c.postId) && !takenAuthors.has(c.author.toLowerCase()) && c.closeness >= EXPLORE_MIN_CLOSENESS
  );
  if (rest.length === 0) return null;
  const sorted = [...rest].map((c) => c.closeness).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const pool = rest.filter((c) => c.closeness <= median);
  // Discovery means new people too: accounts not followed yet come first.
  return (
    [...(pool.length > 0 ? pool : rest)].sort(
      (a, b) => Number(a.sourceKind === 'account') - Number(b.sourceKind === 'account') || b.engagement - a.engagement
    )[0] ?? null
  );
}

export async function runRecommendations(
  repo: VaultRepository,
  deps: RecommendDeps,
  options: RecommendOptions
): Promise<RecommendRunResult> {
  const nowFn = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const startedAt = nowFn();
  const runId = repo.recommendations.startRun(options.trigger, startedAt.toISOString());
  const notes: string[] = [];
  let queryCount = 0;

  try {
    const docs = repo.recommendations.listVaultDocs();
    if (docs.length < MIN_VAULT_ITEMS) throw new NotEnoughVaultError(docs.length);
    const profile = buildProfile(repo, docs);

    // 1. Sources
    const keywordNote = await refreshKeywords(repo, deps, profile, options.regenerateKeywords ?? false);
    if (keywordNote) notes.push(keywordNote);
    const keywords = repo.recommendations
      .listSources('keyword')
      .filter((r) => r.enabled)
      .map((r) => r.value);
    const accounts = resolveAccounts(repo, options.authorMinItems)
      .filter((a) => a.enabled)
      .map((a) => a.handle);
    const plan = planQueries(keywords, accounts);
    queryCount = plan.length;
    if (plan.length === 0) throw new Error('no search terms or accounts to search (add some in Settings)');
    const followed = new Set(accounts.map((a) => a.toLowerCase()));

    // 2. Collect
    const until = Math.floor(startedAt.getTime() / 1000);
    const since = Math.floor((startedAt.getTime() - WINDOW_MS) / 1000);
    const found = new Map<string, Candidate>();
    let failures = 0;
    let firstError = '';
    for (let i = 0; i < plan.length; i += 1) {
      if (i > 0) await sleep(PAUSE_BETWEEN_QUERIES_MS);
      const q = plan[i];
      let posts: XPostCandidate[];
      try {
        posts = await deps.search(q.query, { sort: 'popular', since, until });
      } catch (err) {
        failures += 1;
        firstError ||= message(err);
        deps.log?.(`search "${q.label}": ${message(err)}`);
        continue;
      }
      for (const p of posts) {
        const byFollowed = followed.has(p.author.toLowerCase());
        const existing = found.get(p.postId);
        // A followed account's post is labelled as such even if a search term found it first.
        if (existing && (existing.sourceKind === 'account' || !byFollowed)) continue;
        found.set(p.postId, {
          ...p,
          sourceKind: byFollowed ? 'account' : 'keyword',
          sourceValue: byFollowed ? p.author : q.kind === 'keyword' ? q.label : p.author,
          neighbors: [],
          closeness: 0,
          engagement: 0,
          score: 0,
        });
      }
    }
    if (failures === plan.length) throw new Error(`Yahoo! リアルタイム検索 failed: ${firstError}`);
    if (failures > 0) notes.push(`${plan.length} 件中 ${failures} 件の検索に失敗: ${firstError}`);

    // 3. Filter
    const known = repo.recommendations.knownPostIds([...found.keys()]);
    const sinceIso = new Date(since * 1000).toISOString();
    const candidates = [...found.values()].filter(
      (c) =>
        !c.isReply &&
        `${c.text} ${c.quotedText ?? ''}`.trim().length >= MIN_TEXT_CHARS &&
        !looksLikeAd(c.text) &&
        (c.sourceKind === 'account' || c.likes >= options.minLikes) &&
        c.postedAt >= sinceIso &&
        !known.has(c.postId) &&
        !repo.findByUrl(c.url)
    );

    // 4. Score
    const index = new SimilarityIndex(docs.map((d) => ({ id: d.id, text: docText(d), weight: d.inProject ? 1.15 : 1 })));
    const dismissed = repo.recommendations.listDismissed(100);
    const dismissedIndex =
      dismissed.length > 0 ? new SimilarityIndex(dismissed.map((d, i) => ({ id: i + 1, text: d.text }))) : null;
    for (const c of candidates) {
      const text = `${c.text}\n${c.quotedText ?? ''}`;
      c.neighbors = index.nearest(text, 3);
      c.closeness = closeness(c.neighbors);
      c.engagement = Math.min(1, Math.log10(c.likes + 1) / 4);
      const penalty = dismissedIndex ? Math.max(0, (dismissedIndex.nearest(text, 1)[0]?.similarity ?? 0) - 0.15) * 0.8 : 0;
      c.score = 0.65 * c.closeness + 0.25 * c.engagement + (c.sourceKind === 'account' ? 0.06 : 0) - penalty;
    }

    const perAuthor = new Map<string, number>();
    const shortlist: Candidate[] = [];
    for (const c of [...candidates].sort((a, b) => b.score - a.score)) {
      if (shortlist.length >= SHORTLIST_BY_SCORE) break;
      const n = perAuthor.get(c.author.toLowerCase()) ?? 0;
      if (n >= MAX_PER_AUTHOR) continue;
      perAuthor.set(c.author.toLowerCase(), n + 1);
      shortlist.push(c);
    }
    const inShortlist = new Set(shortlist.map((c) => c.postId));
    shortlist.push(
      ...candidates
        .filter((c) => !inShortlist.has(c.postId))
        .sort((a, b) => b.engagement - a.engagement)
        .slice(0, SHORTLIST_EXPLORE)
    );

    // 5. Pick
    const titles = new Map(docs.map((d) => [d.id, d.title]));
    const related = (c: Candidate) => c.neighbors.filter((n) => n.similarity >= RELATED_MIN_SIMILARITY).map((n) => n.id);
    let picks: Array<{ c: Candidate; slot: 'match' | 'explore'; reason: string | null }> = [];
    let usedAi = false;
    if (deps.chat && shortlist.length > 0) {
      const keyed = new Map(shortlist.map((c, i) => [`p${i + 1}`, c]));
      const posts: PromptPost[] = [...keyed].map(([key, c]) => ({
        key,
        author: c.author,
        likes: c.likes,
        text: c.text,
        quotedText: c.quotedText,
        near: related(c).map((id) => titles.get(id) ?? '').filter(Boolean),
      }));
      try {
        const answer = await deps.chat(buildPickMessages({ profile, posts, count: options.count }));
        picks = parsePickOutput(answer, { keys: new Set(keyed.keys()), count: options.count }).map((p) => ({
          c: keyed.get(p.key)!,
          slot: p.slot,
          reason: p.reason,
        }));
        usedAi = true;
      } catch (err) {
        notes.push(`AI の選定に失敗したため点数順で選びました: ${message(err)}`);
        deps.log?.(`picks: ${message(err)}`);
      }
      if (usedAi && options.count > 1 && picks.length < options.count && !picks.some((p) => p.slot === 'explore')) {
        const explore = pickExplore(shortlist, picks.map((p) => p.c));
        if (explore) picks.push({ c: explore, slot: 'explore', reason: null });
      }
    }
    if (!usedAi) {
      picks = pickDeterministic(shortlist, options.count).map((p) => ({ ...p, reason: null }));
    }

    const drafts: RecommendationDraft[] = picks.map(({ c, slot, reason }) => ({
      postId: c.postId,
      url: c.url,
      author: c.author,
      authorName: c.authorName,
      text: c.text,
      quotedText: c.quotedText,
      postedAt: c.postedAt,
      likes: c.likes,
      reposts: c.reposts,
      mediaCount: c.mediaCount,
      sourceKind: c.sourceKind,
      sourceValue: c.sourceValue,
      slot,
      reason,
      relatedItemIds: related(c),
      score: Math.round(c.score * 1000) / 1000,
    }));
    const finishedAt = nowFn().toISOString();
    repo.recommendations.insertBatch(runId, drafts, finishedAt);
    const note = notes.length > 0 ? notes.join(' / ').slice(0, MAX_NOTE_CHARS) : null;
    repo.recommendations.finishRun(
      runId,
      { status: 'done', error: note, queryCount, candidateCount: candidates.length, picked: drafts.length, usedAi },
      finishedAt
    );
    return { runId, queryCount, candidateCount: candidates.length, picked: drafts.length, usedAi, note };
  } catch (err) {
    repo.recommendations.finishRun(runId, { status: 'failed', error: message(err).slice(0, MAX_NOTE_CHARS), queryCount }, nowFn().toISOString());
    throw err;
  }
}
