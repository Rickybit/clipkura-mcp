import type { FetchedImage, WebFetchResult } from './types.js';
import { assertSafeUrl, decodeBufferText, safeFetch } from './ssrf.js';
import { decodeHtml } from '../core/html.js';

// Re-exported for existing importers; new code should import from core/.
export { decodeHtml } from '../core/html.js';
export type { WebFetchResult } from './types.js';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const GITHUB_RESERVED_ROOTS = new Set([
  'features',
  'marketplace',
  'explore',
  'topics',
  'trending',
  'collections',
  'events',
  'sponsors',
  'settings',
  'organizations',
  'orgs',
  'login',
  'signup',
  'search',
  'notifications',
  'pulls',
  'issues',
  'about',
  'pricing',
  'enterprise',
  'security',
]);


async function fetchText(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 15_000
): Promise<{ ok: boolean; status: number; text: string; contentType: string; finalUrl: string }> {
  const res = await safeFetch(url, {
    headers: { 'user-agent': USER_AGENT, ...headers },
    timeoutMs,
  });
  const contentType = res.headers.get('content-type') || '';
  const text = decodeBufferText(res.buffer, contentType);
  return {
    ok: res.ok,
    status: res.status,
    text,
    contentType,
    finalUrl: res.finalUrl,
  };
}

/** GitHub's generated social card for a repository (or one of its issues). */
function githubCardImage(owner: string, repo: string, issueNumber?: string): FetchedImage[] {
  const parts = [owner, repo].map(encodeURIComponent);
  const suffix = issueNumber ? `/issues/${issueNumber}` : '';
  return [{ url: `https://opengraph.githubassets.com/1/${parts.join('/')}${suffix}`, width: 1200, height: 600 }];
}

/** The page's og:image / twitter:image as an absolute http(s) URL, with its size when declared. */
export function getPageImage(html: string, pageUrl: string): FetchedImage[] {
  const raw = getMeta(html, ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']);
  if (!raw) return [];
  let abs: URL;
  try {
    abs = new URL(raw, pageUrl);
  } catch {
    return [];
  }
  if (abs.protocol !== 'https:' && abs.protocol !== 'http:') return [];
  const size = (name: string): number | undefined => {
    const n = Number.parseInt(getMeta(html, [name]) ?? '', 10);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const image: FetchedImage = { url: abs.toString() };
  const width = size('og:image:width');
  const height = size('og:image:height');
  if (width && height) {
    image.width = width;
    image.height = height;
  }
  return [image];
}

export function getMeta(html: string, names: string[]): string | null {
  const lowerNames = new Set(names.map((n) => n.toLowerCase()));
  const metaTagRe = /<meta\b[^>]*>/gi;
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  const found = new Map<string, string>();

  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = metaTagRe.exec(html)) !== null) {
    const tag = tagMatch[0];
    let key: string | null = null;
    let content: string | null = null;
    attrRe.lastIndex = 0;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRe.exec(tag)) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (attrName === 'name' || attrName === 'property') {
        key = attrVal.trim().toLowerCase();
      } else if (attrName === 'content') {
        content = attrVal;
      }
    }
    if (key && lowerNames.has(key) && content !== null && content.trim() && !found.has(key)) {
      found.set(key, decodeHtml(content.trim()));
    }
  }

  for (const name of names) {
    const val = found.get(name.toLowerCase());
    if (val) return val;
  }
  return null;
}

function stripHtmlToText(html: string): string {
  let cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');

  // Prefer <article> or <main> if present and substantial
  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  if (articleMatch && articleMatch[1].length > 300) {
    cleaned = articleMatch[1];
  } else if (mainMatch && mainMatch[1].length > 300) {
    cleaned = mainMatch[1];
  }

  cleaned = cleaned
    .replace(/<\/?(?:p|div|section|br|li|tr|h[1-6]|blockquote|pre)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  return decodeHtml(cleaned)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const iso = raw.match(/\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

interface GitHubFetchContext {
  ref?: string;
  isReleases?: boolean;
  releaseTag?: string;
  issueNumber?: string;
}

/**
 * The fields read from the GitHub and Hugging Face APIs. The JSON is not
 * validated: the code below checks the types it depends on itself.
 */
interface GitHubRepoJson {
  stargazers_count?: number;
  license?: { spdx_id?: string; name?: string } | null;
  language?: string | null;
  topics?: string[];
  description?: string | null;
  homepage?: string | null;
  pushed_at?: string;
  updated_at?: string;
}

interface GitHubIssueJson {
  title?: string;
  user?: { login?: string };
  body?: string | null;
  state?: string;
  updated_at?: string;
  created_at?: string;
}

interface GitHubReleaseJson {
  tag_name?: string;
  name?: string | null;
  body?: string | null;
  published_at?: string | null;
  created_at?: string;
}

interface HuggingFaceModelJson {
  default_branch?: string;
  tags?: string[];
  pipeline_tag?: string;
  downloads?: number;
  likes?: number;
  lastModified?: string;
  createdAt?: string;
  cardData?: { summary?: string };
}

async function fetchGitHubRepo(
  url: string,
  owner: string,
  repo: string,
  ctx: GitHubFetchContext = {}
): Promise<WebFetchResult | null> {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);

  const apiRes = await fetchText(`https://api.github.com/repos/${encOwner}/${encRepo}`, {
    accept: 'application/vnd.github+json',
  });
  if (!apiRes.ok) return null;
  let info: GitHubRepoJson;
  try {
    info = JSON.parse(apiRes.text) as GitHubRepoJson;
  } catch {
    return null;
  }

  const stars = typeof info.stargazers_count === 'number' ? info.stargazers_count : null;
  const license = info.license?.spdx_id || info.license?.name || null;
  const language = info.language || null;
  const topics: string[] = Array.isArray(info.topics) ? info.topics : [];
  const description = info.description || '';

  const tags = new Set<string>(['GitHub']);
  if (language) tags.add(language);
  for (const t of topics.slice(0, 5)) tags.add(t);

  // Specific GitHub Issue (/owner/repo/issues/<number>)
  if (ctx.issueNumber) {
    const issueRes = await fetchText(
      `https://api.github.com/repos/${encOwner}/${encRepo}/issues/${encodeURIComponent(ctx.issueNumber)}`,
      { accept: 'application/vnd.github+json' }
    );
    if (issueRes.ok) {
      try {
        const issue = JSON.parse(issueRes.text) as GitHubIssueJson;
        const issueTitle = String(issue.title || `Issue #${ctx.issueNumber}`);
        const issueAuthor = issue.user?.login || owner;
        const issueBody = String(issue.body || '').slice(0, 8000);
        const state = issue.state ? `State: ${issue.state}` : null;
        const header = [`GitHub Issue ${owner}/${repo}#${ctx.issueNumber}`, state]
          .filter(Boolean)
          .join(' / ');
        const body = [header, issueTitle, issueBody].filter(Boolean).join('\n\n');
        const title = `${repo} #${ctx.issueNumber}：${issueTitle.slice(0, 70)}（GitHub）`;
        const date = normalizeDate(issue.updated_at || issue.created_at);
        return {
          source: 'github',
          url,
          title,
          author: issueAuthor,
          sourceDate: date,
          description: issueTitle,
          content: body,
          externalLinks: info.homepage ? [String(info.homepage)] : [],
          images: githubCardImage(owner, repo, ctx.issueNumber),
          metadata: {
            stars,
            license,
            language,
            topics,
            fullName: `${owner}/${repo}`,
            issueNumber: Number(ctx.issueNumber),
            issueState: issue.state ?? null,
          },
          suggestedDraft: {
            kind: 'article',
            title,
            body: body.slice(0, 3000),
            url,
            author: issueAuthor,
            sourceDate: date,
            tags: [...tags],
          },
        };
      } catch {
        // fall through to repo metadata + README
      }
    }
  }

  // Specific release or latest release (/owner/repo/releases...)
  let releaseSummary = '';
  let releaseTitleSuffix = '';
  let releaseDate: string | null = null;
  if (ctx.isReleases) {
    const releaseUrl = ctx.releaseTag
      ? `https://api.github.com/repos/${encOwner}/${encRepo}/releases/tags/${encodeURIComponent(ctx.releaseTag)}`
      : `https://api.github.com/repos/${encOwner}/${encRepo}/releases/latest`;
    const relRes = await fetchText(releaseUrl, { accept: 'application/vnd.github+json' });
    if (relRes.ok) {
      try {
        const rel = JSON.parse(relRes.text) as GitHubReleaseJson;
        const tag = rel.tag_name || ctx.releaseTag || '';
        const relName = rel.name || tag;
        releaseDate = normalizeDate(rel.published_at || rel.created_at);
        if (tag) releaseTitleSuffix = ` ${tag}`;
        const relBody = String(rel.body || '').slice(0, 4000);
        releaseSummary = [`--- Release ${relName} ---`, relBody].filter(Boolean).join('\n');
      } catch {
        // ignore release parse failure
      }
    }
  }

  let readme = '';
  const readmeUrl = ctx.ref
    ? `https://api.github.com/repos/${encOwner}/${encRepo}/readme?ref=${encodeURIComponent(ctx.ref)}`
    : `https://api.github.com/repos/${encOwner}/${encRepo}/readme`;
  let readmeRes = await fetchText(readmeUrl, {
    accept: 'application/vnd.github.raw+json',
  });
  if (!readmeRes.ok && ctx.ref) {
    readmeRes = await fetchText(`https://api.github.com/repos/${encOwner}/${encRepo}/readme`, {
      accept: 'application/vnd.github.raw+json',
    });
  }
  if (readmeRes.ok) {
    readme = readmeRes.text.slice(0, 12_000);
  }

  const headerParts = [
    `GitHubリポジトリ ${owner}/${repo}${ctx.ref ? ` (${ctx.ref})` : ''}`,
    stars !== null ? `Star ${stars.toLocaleString()}` : null,
    license ? `License: ${license}` : null,
    language ? `Language: ${language}` : null,
  ].filter(Boolean);

  const summaryBody = [
    headerParts.join(' / '),
    description,
    releaseSummary,
    readme ? `\n--- README抜粋 ---\n${readme.slice(0, 4000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const title = description
    ? `${repo}${releaseTitleSuffix}：${description.slice(0, 70)}（GitHub）`
    : `${owner}/${repo}${releaseTitleSuffix}（GitHub）`;

  const sourceDate = releaseDate || normalizeDate(info.pushed_at || info.updated_at);

  return {
    source: 'github',
    url,
    title,
    author: owner,
    sourceDate,
    description,
    content: summaryBody,
    externalLinks: info.homepage ? [String(info.homepage)] : [],
    images: githubCardImage(owner, repo),
    metadata: {
      stars,
      license,
      language,
      topics,
      fullName: `${owner}/${repo}`,
      ...(ctx.ref ? { ref: ctx.ref } : {}),
    },
    suggestedDraft: {
      kind: 'article',
      title,
      body: summaryBody.slice(0, 3000),
      url,
      author: owner,
      sourceDate,
      tags: [...tags],
    },
  };
}

async function fetchHuggingFaceRepo(
  url: string,
  owner: string,
  repo: string,
  explicitBranch?: string
): Promise<WebFetchResult | null> {
  const encOwner = encodeURIComponent(owner);
  const encRepo = encodeURIComponent(repo);

  const apiRes = await fetchText(`https://huggingface.co/api/models/${encOwner}/${encRepo}`, {
    accept: 'application/json',
  });
  let info: HuggingFaceModelJson = {};
  if (apiRes.ok) {
    try {
      info = JSON.parse(apiRes.text) as HuggingFaceModelJson;
    } catch {
      info = {};
    }
  }

  const defaultBranch =
    explicitBranch ||
    (typeof info.default_branch === 'string' && info.default_branch.trim()
      ? info.default_branch.trim()
      : 'main');

  let readmeRes = await fetchText(
    `https://huggingface.co/${encOwner}/${encRepo}/raw/${encodeURIComponent(defaultBranch)}/README.md`
  );
  if (!readmeRes.ok && defaultBranch !== 'main') {
    readmeRes = await fetchText(`https://huggingface.co/${encOwner}/${encRepo}/raw/main/README.md`);
  }
  if (!apiRes.ok && !readmeRes.ok) return null;

  const readme = readmeRes.ok ? readmeRes.text.slice(0, 12_000) : '';
  const hfTags: string[] = Array.isArray(info.tags) ? info.tags : [];
  const tags = new Set<string>(['Hugging Face']);
  if (hfTags.includes('gguf') || /gguf/i.test(repo)) tags.add('GGUF');
  if (info.pipeline_tag) tags.add(String(info.pipeline_tag));

  const title = `${owner}/${repo}（Hugging Face）`;
  const body = [
    `Hugging Faceモデルページ ${owner}/${repo}`,
    info.pipeline_tag ? `Pipeline: ${info.pipeline_tag}` : null,
    typeof info.downloads === 'number' ? `Downloads: ${info.downloads.toLocaleString()}` : null,
    readme ? `\n--- Model Card抜粋 ---\n${readme.slice(0, 4000)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    source: 'huggingface',
    url,
    title,
    author: owner,
    sourceDate: normalizeDate(info.lastModified || info.createdAt),
    description: info.cardData?.summary || null,
    content: body,
    externalLinks: [],
    metadata: {
      downloads: info.downloads ?? null,
      likes: info.likes ?? null,
      pipelineTag: info.pipeline_tag ?? null,
      defaultBranch,
      hfTags: hfTags.slice(0, 15),
    },
    suggestedDraft: {
      kind: 'article',
      title,
      body: body.slice(0, 3000),
      url,
      author: owner,
      sourceDate: normalizeDate(info.lastModified || info.createdAt),
      tags: [...tags],
    },
  };
}

export async function fetchWebPage(url: string): Promise<WebFetchResult> {
  const parsed = await assertSafeUrl(url);
  const host = parsed.hostname.toLowerCase();

  // GitHub repo shortcut (root, /tree/<branch>, /releases, /issues)
  if (host === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 2 && !GITHUB_RESERVED_ROOTS.has(parts[0].toLowerCase())) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/, '');
      if (parts.length === 2) {
        const gh = await fetchGitHubRepo(url, owner, repo);
        if (gh) return gh;
      } else if (parts[2] === 'tree') {
        const gh = await fetchGitHubRepo(url, owner, repo, { ref: parts[3] });
        if (gh) return gh;
      } else if (parts[2] === 'releases') {
        const releaseTag = parts[3] === 'tag' && parts[4] ? parts[4] : undefined;
        const gh = await fetchGitHubRepo(url, owner, repo, { isReleases: true, releaseTag });
        if (gh) return gh;
      } else if (parts[2] === 'issues') {
        const issueNumber = parts.length === 4 && /^\d+$/.test(parts[3]) ? parts[3] : undefined;
        const gh = await fetchGitHubRepo(url, owner, repo, { issueNumber });
        if (gh) return gh;
      }
    }
  }

  // Hugging Face model shortcut (root or /tree/<branch>)
  if (host === 'huggingface.co') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (
      parts.length >= 2 &&
      !['datasets', 'spaces', 'docs', 'blog', 'papers'].includes(parts[0].toLowerCase())
    ) {
      if (parts.length === 2) {
        const hf = await fetchHuggingFaceRepo(url, parts[0], parts[1]);
        if (hf) return hf;
      } else if (parts[2] === 'tree' && parts[3]) {
        const hf = await fetchHuggingFaceRepo(url, parts[0], parts[1], parts[3]);
        if (hf) return hf;
      }
    }
  }

  const res = await fetchText(url, {
    accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
    'accept-language': 'ja,en;q=0.8',
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while fetching ${url}`);
  }

  const html = res.text;
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    getMeta(html, ['og:title', 'twitter:title']) ||
    (titleMatch ? decodeHtml(titleMatch[1].replace(/\s+/g, ' ').trim()) : '') ||
    url;
  const description = getMeta(html, ['og:description', 'description', 'twitter:description']);
  const author =
    getMeta(html, ['author', 'article:author', 'og:site_name']) || parsed.hostname.replace(/^www\./, '');
  const sourceDate = normalizeDate(
    getMeta(html, ['article:published_time', 'datePublished', 'pubdate', 'date'])
  );

  const plainText = res.contentType.toLowerCase().includes('text/plain')
    ? html.trim()
    : stripHtmlToText(html);
  const excerpt = plainText.slice(0, 8000);

  const linkRe = /href=["'](https?:\/\/[^"']+)["']/gi;
  const links = new Set<string>();
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(html)) !== null && links.size < 20) {
    try {
      const lu = new URL(lm[1]);
      if (lu.hostname !== parsed.hostname) links.add(lm[1]);
    } catch {
      // ignore
    }
  }

  const draftBody = [description, excerpt.slice(0, 2800)].filter(Boolean).join('\n\n');

  return {
    source: 'web',
    url,
    title,
    author,
    sourceDate,
    description,
    content: excerpt,
    externalLinks: [...links],
    images: res.contentType.toLowerCase().includes('text/plain') ? [] : getPageImage(html, url),
    metadata: { hostname: parsed.hostname },
    suggestedDraft: {
      kind: 'article',
      title,
      body: draftBody || title,
      url,
      author,
      sourceDate,
      tags: [],
    },
  };
}
