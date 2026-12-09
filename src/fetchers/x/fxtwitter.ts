/**
 * api.fxtwitter.com: the opt-in fallback when syndication cannot return the
 * start post. It gives one post (and its quote) with no thread traversal.
 */
import { decodeBufferText } from '../ssrf.js';
import type { FetchedQuotedPost, FetchedTweetPost, TweetMediaItem, XThreadResult } from '../types.js';
import { DEFAULT_FETCH_MAX_BYTES, SYND_TIMEOUT_MS, USER_AGENT } from './constants.js';
import { buildSuggestedDraft, countTcoLinks, extractExternalUrls, renderDigest } from './digest.js';
import { downloadPostMedia } from './media.js';
import { parseSourceDate, postUrl, withMediaSize } from './posts.js';
import type { XFetchRun } from './run.js';

interface FxPhoto {
  url?: unknown;
  width?: number;
  height?: number;
}

interface FxArticle {
  title?: string;
  content?: { blocks?: Array<{ text?: unknown } | null> };
}

interface FxPost {
  id?: string | number;
  author?: { screen_name?: string; name?: string };
  created_at?: string;
  likes?: number;
  text?: string;
  is_note_tweet?: unknown;
  article?: FxArticle;
  media?: { photos?: FxPhoto[] };
}

interface FxTweet extends FxPost {
  replying_to_status?: string;
  quote?: FxPost;
}

function fxPhotos(photos: FxPhoto[] | undefined): TweetMediaItem[] {
  return (photos || []).map((p) => {
    const urlStr = String(p.url);
    return {
      type: 'photo' as const,
      url: urlStr,
      mediumUrl: withMediaSize(urlStr, 'medium'),
      width: typeof p.width === 'number' ? p.width : undefined,
      height: typeof p.height === 'number' ? p.height : undefined,
    };
  });
}

/** The fallback result, or null when fxtwitter fails too (any error). */
export async function fetchViaFxTwitter(
  run: XFetchRun,
  postId: string,
  authorHint: string | null
): Promise<XThreadResult | null> {
  const remainingMs = run.deadline - run.ports.clock.now();
  if (remainingMs <= 0) return null;

  const userSeg = authorHint || 'i';
  const url = `https://api.fxtwitter.com/${encodeURIComponent(userSeg)}/status/${postId}`;
  try {
    const res = await run.ports.http(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'application/json' },
      timeoutMs: Math.min(SYND_TIMEOUT_MS, remainingMs),
      maxBytes: DEFAULT_FETCH_MAX_BYTES,
    });
    if (!res.ok) return null;
    const rawText = decodeBufferText(res.buffer, res.headers.get('content-type') || '');
    const data = JSON.parse(rawText) as { tweet?: FxTweet } | null;
    const tw = data?.tweet;
    if (!tw || !tw.id) return null;

    const author = tw.author?.screen_name || authorHint || '?';
    const createdAt = tw.created_at || null;
    const sourceDate = parseSourceDate(createdAt);
    const articleTitle = tw.article?.title || null;
    const articleBlocks = tw.article?.content?.blocks;
    const text = articleBlocks
      ? [
          articleTitle ? `# ${articleTitle}` : '',
          ...articleBlocks.map((b) => (b?.text ? String(b.text) : '')).filter(Boolean),
        ]
          .filter(Boolean)
          .join('\n\n')
      : tw.text || '';

    const media = fxPhotos(tw.media?.photos);

    const post: FetchedTweetPost = {
      id: String(tw.id),
      author,
      authorName: tw.author?.name,
      createdAt,
      sourceDate,
      favoriteCount: typeof tw.likes === 'number' ? tw.likes : null,
      text,
      isNote: Boolean(tw.is_note_tweet),
      isArticle: Boolean(tw.article),
      articleTitle,
      noteCompleted: true,
      parent: tw.replying_to_status || null,
      url: postUrl(author, String(tw.id)),
      media,
    };

    const quoted: FetchedQuotedPost[] = [];
    const quote = tw.quote;
    if (quote?.id) {
      const qAuthor = quote.author?.screen_name || '?';
      quoted.push({
        id: String(quote.id),
        author: qAuthor,
        createdAt: quote.created_at || null,
        favoriteCount: typeof quote.likes === 'number' ? quote.likes : null,
        text: quote.text || '',
        isNote: Boolean(quote.is_note_tweet),
        isArticle: Boolean(quote.article),
        articleTitle: quote.article?.title || null,
        quoteOf: post.id,
        url: postUrl(qAuthor, String(quote.id)),
        media: fxPhotos(quote.media?.photos),
      });
    }

    const externalLinks = extractExternalUrls([post.text, ...quoted.map((q) => q.text)]);
    const notes = [
      'Fetched via api.fxtwitter.com fallback because cdn.syndication.twimg.com was unavailable. Full self-reply thread traversal may be limited.',
    ];

    if (run.options.downloadMedia && run.options.mediaDir) {
      const mediaNotes = await downloadPostMedia(run.ports, [post, ...quoted], run.options.mediaDir, run.deadline);
      notes.push(...mediaNotes);
    }

    const digest = renderDigest({
      startId: postId,
      posts: [post],
      ancestors: [],
      replies: [],
      quoted,
      notes,
    });

    return {
      source: 'fxtwitter_fallback',
      startId: postId,
      rootId: post.id,
      author: post.author,
      canonicalUrl: post.url,
      posts: [post],
      ancestors: [],
      replies: [],
      quoted,
      externalLinks,
      excluded: 0,
      notes,
      digest,
      diagnostics: {
        chainOk: true,
        startIncluded: true,
        notesCompleted: 1,
        tcoRemaining: countTcoLinks(digest),
        startPageOk: false,
        uncompletedLongform: 0,
        elapsedMs: run.elapsedMs(),
      },
      suggestedDraft: buildSuggestedDraft([post], quoted, [], externalLinks),
    };
  } catch {
    return null;
  }
}
