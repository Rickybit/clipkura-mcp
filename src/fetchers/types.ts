/**
 * What the fetchers return. Types only, with no runtime imports, so the web UI
 * can use them for the /api/fetch response without pulling in Node modules.
 */
import type { ItemKind } from '../types.js';

/** The item draft every fetcher proposes from what it read. */
export interface SuggestedDraft {
  kind: ItemKind;
  title: string;
  body: string;
  url: string;
  author: string | null;
  sourceDate: string | null;
  tags: string[];
}

export interface TweetLink {
  tco: string;
  url: string;
}

/** A video a post has: MP4 files of the same video, the smallest bitrate first. */
export interface FetchedVideo {
  /** Null when not known (animated GIFs). */
  seconds: number | null;
  files: Array<{ url: string; bitrate: number }>;
}

export interface TweetMediaItem {
  type: 'photo' | 'video';
  /** The photo, or the video's poster. */
  url: string;
  mediumUrl: string;
  width?: number;
  height?: number;
  localPath?: string;
  video?: FetchedVideo;
}

export interface FetchedTweetPost {
  id: string;
  author: string;
  authorName?: string;
  createdAt: string | null;
  sourceDate: string | null;
  favoriteCount: number | null;
  text: string;
  isNote: boolean;
  isArticle: boolean;
  articleTitle: string | null;
  noteCompleted: boolean;
  parent: string | null;
  url: string;
  media: TweetMediaItem[];
}

export interface FetchedQuotedPost {
  id: string;
  author: string;
  createdAt: string | null;
  favoriteCount: number | null;
  text: string;
  isNote: boolean;
  isArticle: boolean;
  articleTitle: string | null;
  quoteOf: string;
  url: string;
  media: TweetMediaItem[];
}

/**
 * Where an X post was read from: the paid X API (when a bearer token is set),
 * the third-party fxtwitter API (when allowed), or X's official oEmbed, which
 * anyone can use but gives the text only.
 */
export type XFetchSource = 'x_api' | 'fxtwitter' | 'oembed';

export interface XThreadResult {
  source: XFetchSource;
  startId: string;
  rootId: string | null;
  author: string | null;
  canonicalUrl: string;
  posts: FetchedTweetPost[];
  ancestors: FetchedTweetPost[];
  replies: FetchedTweetPost[];
  quoted: FetchedQuotedPost[];
  externalLinks: string[];
  excluded: number;
  notes: string[];
  digest: string;
  diagnostics: {
    /** False when the thread around the start post could not be read in full. */
    chainOk: boolean;
    startIncluded: boolean;
    /** Long posts and articles whose full text was read. */
    notesCompleted: number;
    tcoRemaining: number;
    /** Long posts and articles that may be cut off. */
    uncompletedLongform: number;
    /**
     * Photos the posts have that this route could not give (oEmbed only sees
     * their links). The image worker reads such a post again through the X API
     * or fxtwitter to get them.
     */
    photosLeftOut: number;
    elapsedMs: number;
  };
  suggestedDraft: SuggestedDraft;
}

export interface FetchXThreadOptions {
  mode?: 'thread' | 'post';
  downloadMedia?: boolean;
  mediaDir?: string;
  /**
   * Read X posts through api.fxtwitter.com (photos, threads, quotes and long
   * text) when the X API is not set up or fails; without it, posts come from
   * X's oEmbed (text only). The name is kept from when fxtwitter was only a
   * fallback.
   */
  allowFxTwitterFallback?: boolean;
  /** X API bearer token (X_API_BEARER_TOKEN). Set, the X API is tried first. */
  xApiBearerToken?: string;
  totalTimeoutMs?: number;
}

/** An image a fetched post or page points at (not downloaded yet). */
export interface FetchedImage {
  url: string;
  width?: number;
  height?: number;
  /** Set when the image is the poster of a video. */
  video?: FetchedVideo;
}

export interface WebFetchResult {
  source: 'github' | 'huggingface' | 'web';
  url: string;
  title: string;
  author: string | null;
  sourceDate: string | null;
  description: string | null;
  content: string;
  externalLinks: string[];
  /** The page's representative image (og:image), or GitHub's social card. */
  images?: FetchedImage[];
  metadata: Record<string, unknown>;
  suggestedDraft: SuggestedDraft;
}

/**
 * What a fetch yields on its own. Fetchers never look at the vault; matching
 * the result against saved items is services/capture.ts's job.
 */
export type FetchedTarget =
  | {
      type: 'x_thread';
      data: XThreadResult;
    }
  | {
      type: 'web';
      data: WebFetchResult;
    };
