import { useCallback, useEffect, useState } from 'react';
import { ImageIcon, Loader2 } from 'lucide-react';
import type { ItemMediaQueueStats } from '../../../src/types';
import { api } from '../api';
import { ImageDescriptionSettings } from './ImageDescriptionSettings';

const POLL_MS = 5000;

/** Settings section: image download status, and fetching the images of items saved earlier. */
export function ImageSettings() {
  const [stats, setStats] = useState<ItemMediaQueueStats | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setStats(await api.getImagesStatus(signal));
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const working = Boolean(stats?.enabled) && (stats?.pending ?? 0) + (stats?.running ?? 0) > 0;
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [working, load]);

  const backfill = async () => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await api.backfillImages();
      setStats(res.status);
      setMessage(res.queued > 0 ? `${res.queued} 件を取得待ちに入れました。裏で順番に取得します。` : '取得待ちに入れるアイテムはありませんでした。');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const todo = (stats?.missing ?? 0) + (stats?.failed ?? 0);

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <ImageIcon size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        6. 画像
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        X の投稿の写真と、Web ページの代表画像（og:image）を保存して、一覧のカードと詳細画面に表示します。画像は手元の
        <code>data/media</code> に保存するので、元の投稿が消えても残ります。
      </div>

      {error && <div className="alert alert-err">{error}</div>}
      {!stats && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {stats && !stats.enabled && (
        <div className="ai-note">
          このサーバーでは画像の保存がオフです（<code>FETCH_IMAGES=false</code>）。
        </div>
      )}

      {stats?.enabled && (
        <>
          <div className="row-wrap" style={{ fontSize: 'var(--text-small)', gap: 14 }}>
            <span>取得済み {stats.done}</span>
            <span>取得待ち {stats.pending + stats.running}</span>
            {stats.failed > 0 && <span>失敗 {stats.failed}</span>}
            <span>未取得 {stats.missing}</span>
          </div>
          {stats.videos && (
            <div className="ai-note">
              {stats.videos.enabled ? (
                <>X の投稿にある動画は {stats.videos.maxSeconds} 秒までなら小さいサイズで保存します。それより長い動画はサムネイルだけを保存します。</>
              ) : (
                <>
                  X の投稿にある動画はサムネイルだけを保存します。動画も小さいサイズで保存するには、<code>.env</code> に <code>FETCH_VIDEOS=true</code>{' '}
                  と書いて再起動します。
                </>
              )}
              動画を読めるのは、X API か fxtwitter を使うときだけです。
            </div>
          )}
          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="btn" disabled={busy || todo === 0} onClick={() => void backfill()}>
              {busy ? <Loader2 size={13} className="spin" /> : <ImageIcon size={13} />}
              未取得と失敗したアイテムの画像を取得{todo > 0 ? `（${todo} 件）` : ''}
            </button>
            {working && (
              <span className="row ai-note" style={{ gap: 6 }}>
                <Loader2 size={13} className="spin" /> 取得中…
              </span>
            )}
          </div>
          <div className="ai-note">
            以前に保存したアイテムや、取り込んだアイテムは、URL を開き直して画像を探します。X oEmbed で本文だけを読んで保存した投稿は、X API か fxtwitter を設定していれば、読み直して写真を足します。X への負荷を抑えるため、1 件ずつ間を空けて取得します。
          </div>
          {message && <div className="alert alert-ok">{message}</div>}
        </>
      )}

      <ImageDescriptionSettings />
    </div>
  );
}
