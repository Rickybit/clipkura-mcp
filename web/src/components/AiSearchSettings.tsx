import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, ScanSearch } from 'lucide-react';
import type { EmbeddingStatus } from '../../../src/types';
import { api } from '../api';

const SETUP_ENV = `EMBED_ENABLED=true
EMBED_API_BASE_URL=https://embed.<tailnet>.ts.net/v1
EMBED_API_KEY=<埋め込みサーバーの EMBED_API_TOKEN と同じ値>`;

interface AiSearchSettingsProps {
  copiedId: string;
  onCopy: (id: string, text: string) => void;
}

/** Settings section: whether AI search is on, how far the vectors are, and how to turn it on. */
export function AiSearchSettings({ copiedId, onCopy }: AiSearchSettingsProps) {
  const [status, setStatus] = useState<EmbeddingStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api
      .getEmbeddingStatus(controller.signal)
      .then(setStatus)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <ScanSearch size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        10. AI 検索（任意）
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        検索欄で「AI」を選ぶと、書いた言葉と意味の近いアイテムを、近い順に並べます。アイテムに同じ言葉が入っていなくても見つかり、キーワードでも当たるものは上に来ます。アイテムの文章は設定した埋め込みサーバーに送って数値の並び（ベクトル）にし、そのベクトルをこのサーバーの DB にしまいます。
      </div>

      {error && <div className="alert alert-err">状態を取得できませんでした: {error}</div>}
      {!status && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {status?.enabled && (
        <>
          <div className="alert alert-ok">
            有効です（<code>{status.model}</code>）
          </div>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
            準備済み {status.embedded.toLocaleString('ja-JP')} 件 · 準備中 {status.pending.toLocaleString('ja-JP')} 件
          </div>
          {status.lastError && (
            <div className="alert alert-warn">
              埋め込みサーバーにつながりません（{status.lastError}）。つながりしだい、準備中のアイテムのベクトルを続けて作ります。
            </div>
          )}
        </>
      )}

      {status && !status.enabled && (
        <>
          {status.disabledReason ? (
            <div className="alert alert-warn">
              <code>EMBED_ENABLED=true</code> ですが、設定に問題があるため無効になっています（{status.disabledReason}）。
              <code>.env</code> を直してサーバーを再起動してください。
            </div>
          ) : (
            <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
              今は無効です（初期設定）。使うには、埋め込みサーバーを立ててから、次の3行をこのサーバーの <code>.env</code>{' '}
              に書いて再起動します。埋め込みサーバーの立て方はリポジトリの <code>embed-server/README.md</code> にあります。
            </div>
          )}
          <div className="enrich-option">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong style={{ fontSize: 'var(--text-base)' }}>埋め込みサーバー</strong>
              <button type="button" className="btn btn-sm" onClick={() => onCopy('embed-env', SETUP_ENV)}>
                {copiedId === 'embed-env' ? <Check size={13} /> : <Copy size={13} />} コピー
              </button>
            </div>
            <div className="brief-box">{SETUP_ENV}</div>
          </div>
        </>
      )}
    </div>
  );
}
