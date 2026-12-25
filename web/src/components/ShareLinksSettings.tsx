import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Loader2, Trash2 } from 'lucide-react';
import type { ShareLink, ShareLinksState } from '../../../src/types';
import { api } from '../api';
import { formatDateTime } from '../utils';

const STATUS_LABELS: Record<ShareLink['status'], string> = {
  active: '公開中',
  expired: '期限切れ',
  revoked: '取り消し済み',
};

const ENV_LINES = `SHARE_ENABLED=true
SHARE_GITHUB_REPO=<GitHub のユーザー名>/clipkura-share
SHARE_GITHUB_TOKEN=<作ったトークン>`;

interface ShareLinksSettingsProps {
  copiedId: string;
  onCopy: (id: string, text: string) => void;
}

/** Settings section: the published links (copy, take down) or how to set GitHub Pages up. */
export function ShareLinksSettings({ copiedId, onCopy }: ShareLinksSettingsProps) {
  const [state, setState] = useState<ShareLinksState | null>(null);
  const [error, setError] = useState('');
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setState(await api.listShares(signal));
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const revoke = async (share: ShareLink) => {
    if (revoking) return;
    if (!window.confirm(`「${share.title}」のリンクを取り消して、GitHub からページを消しますか？`)) return;
    setRevoking(share.id);
    setError('');
    try {
      await api.revokeShare(share.id);
      await load();
    } catch (err) {
      setError(`取り消せませんでした: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRevoking(null);
    }
  };

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <Link2 size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        5. 共有リンク（GitHub Pages・任意）
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        プロジェクト・タグ・検索結果の共有ページを、期限付きのリンクとして渡せます。ページは暗号化して GitHub Pages に置かれ、鍵はリンクの{' '}
        <code>#</code> から後ろにだけ入ります。期限が来ると、このサーバーが自動で消します。
      </div>

      {error && <div className="alert alert-err">{error}</div>}
      {!state && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {state?.enabled && (
        <>
          <div className="alert alert-ok">
            有効です（<code>{state.repo}</code> → <code>{state.pagesUrl}</code>）
          </div>
          {state.shares.length === 0 ? (
            <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
              まだリンクはありません。プロジェクトの「共有」、タグで絞り込んだときの「このタグで共有」、検索したときの「この検索で共有」から作れます。
            </div>
          ) : (
            <div className="share-list">
              {state.shares.map((s) => (
                <div key={s.id} className={`share-row ${s.status === 'active' ? '' : 'inactive'}`}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontWeight: 550, overflowWrap: 'anywhere' }}>{s.title}</div>
                    <div style={{ fontSize: 'var(--text-caption)', color: 'var(--ink-subtle)' }}>
                      {STATUS_LABELS[s.status]} · {s.itemCount} 件 · {formatDateTime(s.createdAt)} 〜{' '}
                      {formatDateTime(s.expiresAt)}
                    </div>
                    {s.lastError && (
                      <div style={{ fontSize: 'var(--text-caption)', color: 'var(--danger-fg)' }}>
                        GitHub から消せていません（自動で再試行します）: {s.lastError}
                      </div>
                    )}
                  </div>
                  {s.status === 'active' && s.link && (
                    <div className="row" style={{ flexShrink: 0 }}>
                      <button type="button" className="btn btn-sm" onClick={() => onCopy(`share-${s.id}`, s.link ?? '')}>
                        {copiedId === `share-${s.id}` ? <Check size={13} /> : <Copy size={13} />} リンク
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={revoking !== null}
                        onClick={() => void revoke(s)}
                        aria-label={`「${s.title}」のリンクを取り消す`}
                      >
                        {revoking === s.id ? <Loader2 size={13} className="spin" /> : <Trash2 size={13} />} 取り消し
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {state && !state.enabled && (
        <>
          {state.disabledReason && (
            <div className="alert alert-warn">
              <code>SHARE_ENABLED=true</code> ですが、設定に問題があるため無効になっています（{state.disabledReason}）。
            </div>
          )}
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 'var(--text-small)', color: 'var(--ink-muted)', lineHeight: 1.8 }}>
            <li>
              GitHub で共有用の<strong>公開</strong>リポジトリを作ります（例: <code>clipkura-share</code>、README を付けて作成）。
            </li>
            <li>
              そのリポジトリの Settings → Pages で、Source を「Deploy from a branch」、Branch を <code>main</code> と{' '}
              <code>/ (root)</code> にして保存します。
            </li>
            <li>
              GitHub の Settings → Developer settings → Fine-grained tokens でトークンを作ります。Repository access
              でこのリポジトリだけを選び、Permissions の Contents を「Read and write」にします。
            </li>
            <li>
              サーバーの <code>.env</code> に次の3行を書いて、サーバーを再起動します。
            </li>
          </ol>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" onClick={() => onCopy('share-env', ENV_LINES)}>
              {copiedId === 'share-env' ? <Check size={13} /> : <Copy size={13} />} コピー
            </button>
          </div>
          <div className="brief-box">{ENV_LINES}</div>
          <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)' }}>
            GitHub Pages のページは誰でも開けますが、置かれるのは暗号文だけで、リンクを持つ人しか読めません。期限切れの削除はこのサーバーが行うので、サーバーが止まっている間は消えません。
          </div>
        </>
      )}
    </div>
  );
}
