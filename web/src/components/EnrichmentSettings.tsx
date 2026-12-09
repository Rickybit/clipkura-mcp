import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Sparkles } from 'lucide-react';
import type { EnrichmentQueueStats } from '../../../src/types';
import { api } from '../api';

const ENV_EXAMPLE = `ENRICH_ENABLED=true
ENRICH_API_BASE_URL=https://api.ai.sakura.ad.jp/v1
ENRICH_API_KEY=<YOUR_API_KEY>
ENRICH_MODEL=preview/DeepSeek-V4.1-Flash-1017`;

interface EnrichmentSettingsProps {
  copiedId: string;
  onCopy: (id: string, text: string) => void;
}

/** Settings section: whether AI summaries are on, and how to turn them on. */
export function EnrichmentSettings({ copiedId, onCopy }: EnrichmentSettingsProps) {
  const [stats, setStats] = useState<EnrichmentQueueStats | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api
      .getEnrichmentStatus(controller.signal)
      .then(setStats)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 16 }}>
        <Sparkles size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        4. AI 要約・提案（任意）
      </h3>
      <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>
        保存したアイテムに AI が短い要約を付け、合いそうなプロジェクトとタグを提案します。提案は、アイテムの詳細画面で承認するまで反映されません。
      </div>

      {error && <div className="alert alert-err">状態を取得できませんでした: {error}</div>}
      {!stats && !error && (
        <div className="row" style={{ fontSize: 13, color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {stats?.enabled && (
        <>
          <div className="alert alert-ok">
            有効です（モデル: <code>{stats.model}</code>）
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
            処理待ち {stats.pending + stats.running} 件 · 完了 {stats.done} 件 · 失敗 {stats.failed} 件 · 承認待ちの提案{' '}
            {stats.pendingSuggestions} 件
          </div>
          <div style={{ fontSize: 13, color: 'var(--ink-subtle)' }}>
            有効にする前からあるアイテムは、サーバーで <code>npm run cli -- enrich all</code> を実行するとまとめて処理できます。
          </div>
        </>
      )}

      {stats && !stats.enabled && (
        <>
          {stats.disabledReason ? (
            <div className="alert alert-warn">
              <code>ENRICH_ENABLED=true</code> ですが、設定に問題があるため無効になっています（{stats.disabledReason}）。
              <code>.env</code> を直してサーバーを再起動してください。
            </div>
          ) : (
            <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
              今は無効です（初期設定）。使うには、サーバーの <code>.env</code> に次の4行を書いて、サーバーを再起動します。
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-sm" onClick={() => onCopy('enrich', ENV_EXAMPLE)}>
              {copiedId === 'enrich' ? <Check size={13} /> : <Copy size={13} />} コピー
            </button>
          </div>
          <div className="brief-box">{ENV_EXAMPLE}</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--ink-subtle)', lineHeight: 1.7 }}>
            <li>
              OpenAI 互換の API ならどれでも使えます。例はさくらの AI Engine です。OpenAI なら{' '}
              <code>https://api.openai.com/v1</code>、手元の Ollama なら <code>http://127.0.0.1:11434/v1</code> を指定し、
              モデル名もそれに合わせます。
            </li>
            <li>
              有効にすると、アイテムの内容（タイトル・本文・メモ・URL）と、プロジェクトの名前・目的が、指定した API に送られます。
            </li>
          </ul>
        </>
      )}
    </div>
  );
}
