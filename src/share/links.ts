import { randomBytes } from 'node:crypto';
import type { ShareConfig } from '../config.js';
import type { VaultRepository } from '../db/vault.js';
import type { ShareLink, ShareLinksState, ShareSourceType } from '../types.js';
import { buildShare, type ShareBundle, type ShareOptions, type ShareSearchDeps, type ShareSource } from './bundle.js';
import { encryptSharePage } from './encrypted.js';
import { SharePublishError, type SharePublisher } from './github.js';
import { renderShareParts } from './render.js';

/** End dates offered for a link, in days. */
export const SHARE_LINK_DAYS = [1, 3, 7, 30] as const;
export type ShareLinkDays = (typeof SHARE_LINK_DAYS)[number];

export type PublishShareResult =
  | { status: 'ok'; share: ShareLink }
  | { status: 'not_found' | 'empty' | 'too_many' | 'unavailable'; message: string }
  | { status: 'publish_failed'; message: string };

/**
 * Builds the page, encrypts it, writes it to the repository and records it.
 * Nothing is recorded if GitHub refuses the file.
 */
export async function publishShareLink(
  repo: VaultRepository,
  publisher: SharePublisher,
  config: Pick<ShareConfig, 'pagesUrl' | 'dir'>,
  source: ShareSource,
  options: ShareOptions,
  days: ShareLinkDays,
  now: Date = new Date(),
  deps: ShareSearchDeps = {}
): Promise<PublishShareResult> {
  const built = await buildShare(repo, source, options, deps, now);
  if (built.status !== 'ok') return built;
  const { bundle } = built;

  const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
  const page = encryptSharePage(renderShareParts(bundle, { expiresAt }), expiresAt);
  // Hex, so no Jekyll rule (leading "_" or ".") can hide the folder.
  const id = randomBytes(12).toString('hex');
  const path = `${config.dir}/${id}/index.html`;
  try {
    await publisher.put(path, page.html, `Add share ${id}`);
  } catch (err) {
    return { status: 'publish_failed', message: errorMessage(err) };
  }

  const share = repo.shares.insert({
    id,
    title: bundle.title,
    sourceType: sourceTypeOf(bundle),
    sourceLabel: sourceLabelOf(bundle),
    itemCount: bundle.itemCount,
    path,
    url: `${config.pagesUrl}${config.dir}/${id}/`,
    key: page.key,
    createdAt: now.toISOString(),
    expiresAt,
  });
  return { status: 'ok', share };
}

export type RevokeShareResult =
  | { status: 'ok'; share: ShareLink }
  | { status: 'not_found' }
  | { status: 'publish_failed'; message: string };

/** Deletes the page now; the link stops working once GitHub Pages updates. */
export async function revokeShareLink(
  repo: VaultRepository,
  publisher: SharePublisher,
  id: string,
  now: Date = new Date()
): Promise<RevokeShareResult> {
  const published = repo.shares.getPublished(id);
  if (!published) return { status: 'not_found' };
  try {
    await publisher.remove(published.path, `Remove share ${id}`);
  } catch (err) {
    const message = errorMessage(err);
    repo.shares.setError(id, message);
    return { status: 'publish_failed', message };
  }
  repo.shares.markRemoved(id, 'revoked', now.toISOString());
  return { status: 'ok', share: repo.shares.get(id) as ShareLink };
}

/** Deletes every page past its end date; failures stay active and are retried next time. */
export async function removeExpiredShareLinks(
  repo: VaultRepository,
  publisher: SharePublisher,
  now: Date = new Date()
): Promise<{ removed: number; failed: number }> {
  let removed = 0;
  let failed = 0;
  for (const due of repo.shares.listDue(now.toISOString())) {
    try {
      await publisher.remove(due.path, `Remove expired share ${due.id}`);
      repo.shares.markRemoved(due.id, 'expired', now.toISOString());
      removed += 1;
    } catch (err) {
      repo.shares.setError(due.id, errorMessage(err));
      failed += 1;
    }
  }
  return { removed, failed };
}

export function shareLinksState(repo: VaultRepository, config: ShareConfig): ShareLinksState {
  return {
    enabled: config.enabled,
    disabledReason: config.disabledReason,
    repo: config.owner && config.repo ? `${config.owner}/${config.repo}` : null,
    pagesUrl: config.pagesUrl || null,
    shares: repo.shares.list(),
  };
}

/** Runs the expiry cleanup in the long-running server. */
export class ShareCleaner {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly repo: VaultRepository,
    private readonly publisher: SharePublisher,
    private readonly intervalMs: number,
    private readonly log: (message: string) => void = (m) => console.log(m)
  ) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = (async () => {
      try {
        const { removed, failed } = await removeExpiredShareLinks(this.repo, this.publisher);
        if (removed > 0 || failed > 0) {
          this.log(`[share] expired links: ${removed} removed${failed > 0 ? `, ${failed} failed (will retry)` : ''}`);
        }
      } catch (err) {
        this.log(`[share] cleanup failed: ${errorMessage(err)}`);
      } finally {
        this.running = null;
      }
    })();
    await this.running;
  }
}

function sourceTypeOf(bundle: ShareBundle): ShareSourceType {
  return bundle.source.type === 'search' ? bundle.source.mode : bundle.source.type;
}

function sourceLabelOf(bundle: ShareBundle): string {
  const { source } = bundle;
  if (source.type === 'project') return source.name;
  const tags = source.tags.map((t) => `#${t}`);
  return source.type === 'tags' ? tags.join(' ') : [source.query, ...tags].join(' ');
}

function errorMessage(err: unknown): string {
  if (err instanceof SharePublishError) return err.message;
  return err instanceof Error ? err.message : String(err);
}
