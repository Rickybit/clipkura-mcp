import { useCallback, useEffect, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import type { ImageDescriptionStats } from '../../../src/types';
import { api } from '../api';

const POLL_MS = 5000;

/** Part of the images section of the settings: descriptions of images for searching, and making those of older items. */
export function ImageDescriptionSettings() {
  const [stats, setStats] = useState<ImageDescriptionStats | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setStats(await api.getImageDescriptionsStatus(signal));
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const waiting = (stats?.pending ?? 0) + (stats?.running ?? 0);
  const working = Boolean(stats?.enabled) && waiting > 0;
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [working, load]);

  const backfill = async () => {
    if (!stats) return;
    const question = `${stats.todo} 件のアイテムの画像を AI に送って、説明を作りますか？API を約 ${stats.todoRequests} 回使います。`;
    if (!confirm(question)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await api.backfillImageDescriptions();
      setStats(res.status);
      setMessage(`${res.queued} 件を作成待ちに入れました。裏で順番に作ります。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h4 style={{ margin: '8px 0 0', fontSize: 'var(--text-base)' }}>
        <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        画像の説明（任意）
      </h4>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        保存した画像を AI が読んで説明を書き、画像の中身も検索で見つかるようにします。説明はメモとは別に保存し、詳細画面の画像の下で読んだり直したりできます。
      </div>
      {error && <div className="alert alert-err">{error}</div>}
      {stats && !stats.enabled && (
        <div className="ai-note">
          {stats.disabledReason ? (
            <>
              <code>ENRICH_DESCRIBE_IMAGES=true</code> ですが、AI 要約の設定に問題があるため無効です（{stats.disabledReason}）。
            </>
          ) : (
            <>
              今は無効です。使うには AI 要約を有効にしたうえで <code>.env</code> に <code>ENRICH_DESCRIBE_IMAGES=true</code>{' '}
              を書いて、サーバーを再起動します。有効にすると、アイテムの画像、題名、本文の最初の300字が、AI 要約と同じサービスに送られます。
            </>
          )}
        </div>
      )}
      {stats?.enabled && (
        <>
          <div className="row-wrap" style={{ fontSize: 'var(--text-small)', gap: 14 }}>
            <span>作成済み {stats.done}</span>
            <span>作成待ち {waiting}</span>
            {stats.failed > 0 && <span>失敗 {stats.failed}</span>}
            {stats.excluded > 0 && <span>削除して対象外 {stats.excluded}</span>}
          </div>
          <div className="row" style={{ gap: 10 }}>
            <button type="button" className="btn" disabled={busy || stats.todo === 0} onClick={() => void backfill()}>
              {busy ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              まだ説明のない画像の説明を作る{stats.todo > 0 ? `（${stats.todo} 件）` : ''}
            </button>
            {working && (
              <span className="row ai-note" style={{ gap: 6 }}>
                <Loader2 size={13} className="spin" /> 作成中…
              </span>
            )}
          </div>
          <div className="ai-note">
            新しく保存した画像には自動で説明を付けます。画像3枚につき API を1回使い、間を空けて1件ずつ処理します。リクエストが多すぎると断られたときは、待ってから続けます。
          </div>
          {message && <div className="alert alert-ok">{message}</div>}
        </>
      )}
    </>
  );
}
