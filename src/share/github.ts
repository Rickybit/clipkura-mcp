import type { ShareConfig } from '../config.js';

/**
 * Writes and deletes share pages in one GitHub repository through the REST
 * contents API. Requests go only to the configured API root, redirects are
 * refused (they could carry the token elsewhere), and the token never
 * appears in errors. Commit messages name only the random share id: the
 * repository is public.
 */
export interface SharePublisher {
  put(path: string, content: string, message: string): Promise<void>;
  /** 'missing' when the file was already gone. */
  remove(path: string, message: string): Promise<'deleted' | 'missing'>;
}

export class SharePublishError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
    this.name = 'SharePublishError';
  }
}

const TIMEOUT_MS = 30_000;

export function createGitHubPublisher(
  config: Pick<ShareConfig, 'owner' | 'repo' | 'branch' | 'token' | 'apiBaseUrl'>,
  fetchImpl: typeof fetch = fetch
): SharePublisher {
  const base = `${config.apiBaseUrl}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/`;
  const fileUrl = (path: string) => base + path.split('/').map(encodeURIComponent).join('/');

  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await fetchImpl(url, {
        ...init,
        headers: {
          authorization: `Bearer ${config.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'clipkura',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new SharePublishError(redact(`GitHub に接続できませんでした: ${reason}`, config.token), null);
    }
  };

  const fail = async (res: Response): Promise<never> => {
    let detail = '';
    try {
      const json = (await res.json()) as { message?: string };
      detail = json.message ?? '';
    } catch {
      // not JSON
    }
    detail = redact(detail.replace(/\s+/g, ' ').trim().slice(0, 200), config.token);
    const hint =
      res.status === 401
        ? 'GitHub のトークンが無効です（期限切れか、値の間違い）'
        : res.status === 403
          ? 'トークンにこのリポジトリへの書き込み権限がありません（Contents: Read and write が必要です）'
          : res.status === 404
            ? 'リポジトリかブランチが見つかりません（SHARE_GITHUB_REPO と、トークンの対象リポジトリを確かめてください）'
            : `GitHub API がエラーを返しました（HTTP ${res.status}）`;
    throw new SharePublishError(detail ? `${hint}: ${detail}` : hint, res.status);
  };

  return {
    async put(path, content, message) {
      const res = await call(fileUrl(path), {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: Buffer.from(content, 'utf8').toString('base64'),
          branch: config.branch,
        }),
      });
      if (!res.ok) await fail(res);
    },

    async remove(path, message) {
      const head = await call(`${fileUrl(path)}?ref=${encodeURIComponent(config.branch)}`, { method: 'GET' });
      if (head.status === 404) return 'missing';
      if (!head.ok) await fail(head);
      const { sha } = (await head.json()) as { sha?: string };
      if (!sha) throw new SharePublishError('GitHub の応答にファイルの sha がありません', head.status);
      const res = await call(fileUrl(path), {
        method: 'DELETE',
        body: JSON.stringify({ message, sha, branch: config.branch }),
      });
      if (res.status === 404) return 'missing';
      if (!res.ok) await fail(res);
      return 'deleted';
    },
  };
}

function redact(text: string, secret: string): string {
  return secret ? text.split(secret).join('[redacted]') : text;
}
