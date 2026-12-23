/** Rendering a fetched thread: the text digest, the save draft and its outbound links. */
import { findUrlCandidates } from '../../core/url.js';
import type { FetchedQuotedPost, FetchedTweetPost, XThreadResult } from '../types.js';

/** Links in the texts that point outside X (t.co, X and image hosts dropped), unnormalized. */
export function extractExternalUrls(texts: string[]): string[] {
  const out = new Set<string>();
  for (const text of texts) {
    for (const cleaned of findUrlCandidates(text)) {
      try {
        const u = new URL(cleaned);
        const host = u.hostname.toLowerCase();
        if (
          host === 't.co' ||
          host === 'pic.twitter.com' ||
          host === 'pbs.twimg.com' ||
          host === 'x.com' ||
          host === 'twitter.com' ||
          host === 'mobile.x.com'
        ) {
          continue;
        }
        out.add(cleaned);
      } catch {
        // ignore
      }
    }
  }
  return [...out];
}

/** The plain-text summary returned as XThreadResult.digest. */
export function renderDigest(input: {
  startId: string;
  posts: FetchedTweetPost[];
  ancestors: FetchedTweetPost[];
  replies: FetchedTweetPost[];
  quoted: FetchedQuotedPost[];
  notes: string[];
}): string {
  const root = input.posts[0];
  const head = root
    ? `[x-thread] @${root.author} / ${input.posts.length} posts / root=${root.id} / start=${input.startId}`
    : `[x-thread] 0 posts / start=${input.startId}`;
  const lines: string[] = [head];

  input.posts.forEach((p, idx) => {
    const fav = typeof p.favoriteCount === 'number' ? ` · fav ${p.favoriteCount}` : '';
    lines.push('', `${idx + 1}. ${p.id} · ${p.createdAt || '?'}${fav}`, p.text);
    for (const m of p.media) {
      if (m.localPath) {
        const dims = m.width && m.height ? `${m.width}x${m.height} ` : '';
        lines.push(`[media] ${m.type === 'video' ? 'video poster' : 'photo'} ${dims}-> ${m.localPath}`);
      }
    }
  });

  if (input.quoted.length > 0) {
    lines.push('', `[x-thread] quoted by the thread (${input.quoted.length}):`);
    for (const q of input.quoted) {
      const fav = typeof q.favoriteCount === 'number' ? ` · fav ${q.favoriteCount}` : '';
      lines.push(`- ${q.id} · @${q.author} · quoted by ${q.quoteOf}${fav}`);
      lines.push(`  ${q.text.replace(/\n/g, ' ')}`);
    }
  }

  if (input.ancestors.length > 0) {
    lines.push(
      '',
      `[x-thread] parent context / ancestors (${input.ancestors.length}):`
    );
    for (const p of input.ancestors) {
      const fav = typeof p.favoriteCount === 'number' ? ` · fav ${p.favoriteCount}` : '';
      lines.push(`- ${p.id} · @${p.author} · ${p.createdAt || '?'}${fav} → ${p.parent || '-'}`);
      lines.push(`  ${p.text.replace(/\n/g, ' ')}`);
    }
  }

  if (input.replies.length > 0) {
    lines.push('', `[x-thread] replies by others (${input.replies.length}):`);
    for (const p of input.replies) {
      lines.push(`- ${p.id} · @${p.author} · ${p.createdAt || '?'} → ${p.parent}`);
      lines.push(`  ${p.text.replace(/\n/g, ' ')}`);
    }
  }

  if (input.notes.length > 0) {
    lines.push('', '[x-thread] notes:');
    for (const n of input.notes) lines.push(`- ${n}`);
  }

  return lines.join('\n');
}

/**
 * The tweet draft offered for saving: title from the first post, body from
 * the thread, and GitHub / Hugging Face tags when it links there.
 */
export function buildSuggestedDraft(
  posts: FetchedTweetPost[],
  quoted: FetchedQuotedPost[],
  replies: FetchedTweetPost[],
  externalLinks: string[]
): XThreadResult['suggestedDraft'] {
  const first = posts[0];
  const author = first ? `@${first.author}` : null;
  const firstLine = (first?.articleTitle || first?.text || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const shortSummary = firstLine.length > 52 ? `${firstLine.slice(0, 52)}…` : firstLine || 'Xポスト';
  const title = author ? `${author}：${shortSummary}` : shortSummary;

  const bodyParts: string[] = [];
  if (posts.length === 1) {
    bodyParts.push(posts[0].text);
  } else {
    posts.forEach((p, idx) => {
      bodyParts.push(`【投稿${idx + 1}】${p.text}`);
    });
  }

  if (quoted.length > 0) {
    for (const q of quoted) {
      bodyParts.push(`【引用元 @${q.author}】${q.text}`);
    }
  }
  if (replies.length > 0) {
    const topReplies = replies.slice(0, 3).map((r) => `@${r.author}: ${r.text.replace(/\n/g, ' ')}`);
    bodyParts.push(`【主な返信】${topReplies.join(' / ')}`);
  }

  // Where the post links to; topic tags come from the presets' tweetTagRules
  // (applied in services/capture.ts).
  const tags = new Set<string>();
  const joined = `${title} ${bodyParts.join(' ')} ${externalLinks.join(' ')}`;
  if (/github\.com/i.test(joined)) tags.add('GitHub');
  if (/huggingface\.co/i.test(joined)) tags.add('Hugging Face');

  return {
    kind: 'tweet',
    title,
    body: bodyParts.join('\n\n'),
    url: first?.url || '',
    author,
    sourceDate: first?.sourceDate || null,
    tags: [...tags],
  };
}

/** t.co links the digest still contains (unexpanded). */
export function countTcoLinks(digest: string): number {
  return (digest.match(/https:\/\/t\.co\/\w+/g) || []).length;
}
