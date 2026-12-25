import { useEffect, useState } from 'react';
import { Check, Copy, Loader2, Sparkles } from 'lucide-react';
import type { EnrichmentQueueStats } from '../../../src/types';
import { api } from '../api';

const SAKURA_SUBAGENT_URL = 'https://github.com/Rickybit/sakura-subagent-mcp';

const PROVIDER_LABELS: Record<string, string> = {
  sakura: 'さくらの AI Engine',
  openai: 'OpenAI',
  custom: 'OpenAI 互換 API',
};

const SETUP_OPTIONS = [
  {
    id: 'sakura',
    title: 'さくらの AI Engine',
    env: `ENRICH_ENABLED=true
ENRICH_PROVIDER=sakura
ENRICH_API_KEY=<さくらの AI Engine のトークン>`,
  },
  {
    id: 'openai',
    title: 'OpenAI',
    env: `ENRICH_ENABLED=true
ENRICH_PROVIDER=openai
ENRICH_API_KEY=<OpenAI の API キー>`,
  },
] as const;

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
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <Sparkles size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        4. AI 要約・AIのプロジェクト（任意）
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        保存したアイテムに AI が短い要約とタグを付け、同じテーマのアイテムを「AIのプロジェクト」にまとめます。合う AIのプロジェクトがなければ、新しく作ります。AIのプロジェクトはプロジェクト画面のタブで見られます。自分で作ったプロジェクトには、AI は何も足しません。
      </div>

      {error && <div className="alert alert-err">状態を取得できませんでした: {error}</div>}
      {!stats && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}

      {stats?.enabled && (
        <>
          <div className="alert alert-ok">
            有効です（{PROVIDER_LABELS[stats.provider ?? ''] ?? stats.provider} · <code>{stats.model}</code>）
          </div>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
            処理待ち {stats.pending + stats.running} 件 · 完了 {stats.done} 件 · 失敗 {stats.failed} 件 · 承認待ちのタグ{' '}
            {stats.pendingSuggestions} 件
          </div>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
            {stats.autoApplyTags ? (
              <>
                タグは承認なしで、1件につき3個までの中心の話題だけ付けます。付いたタグは詳細画面の × で外せて、外したタグは同じアイテムに二度と付きません。外したことのあるタグは
                AI に「付けないタグ」として伝え、2件以上で外した（残したより多い）タグは、自動では付けずに承認を求めます。承認制に戻すには{' '}
                <code>ENRICH_AUTO_APPLY_TAGS=false</code> を書いて再起動します。
                {stats.tagsNeedingApproval.length > 0 && (
                  <div style={{ marginTop: 6 }}>
                    承認を求めるタグ: {stats.tagsNeedingApproval.map((t) => `#${t}`).join(' ')}
                  </div>
                )}
              </>
            ) : (
              <>
                タグも承認制です（<code>ENRICH_AUTO_APPLY_TAGS=false</code>）。承認なしで付けるには、この行を消して再起動します。
              </>
            )}
          </div>
          <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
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
            <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
              今は無効です（初期設定）。使うには、次のどちらかの3行をサーバーの <code>.env</code> に書いて、サーバーを再起動します。
            </div>
          )}
          <div className="enrich-options">
            {SETUP_OPTIONS.map((opt) => (
              <div key={opt.id} className="enrich-option">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 'var(--text-base)' }}>{opt.title}</strong>
                  <button type="button" className="btn btn-sm" onClick={() => onCopy(`enrich-${opt.id}`, opt.env)}>
                    {copiedId === `enrich-${opt.id}` ? <Check size={13} /> : <Copy size={13} />} コピー
                  </button>
                </div>
                <div style={{ fontSize: 'var(--text-note)', color: 'var(--ink-subtle)', lineHeight: 1.6 }}>
                  {opt.id === 'sakura' ? (
                    <>
                      <a href={SAKURA_SUBAGENT_URL} target="_blank" rel="noopener noreferrer">
                        sakura-subagent-mcp
                      </a>{' '}
                      を使っているなら、同じトークン（<code>SAKURA_AI_TOKEN</code>）をそのまま使えます。
                    </>
                  ) : (
                    <>
                      モデルは <code>gpt-6-luna</code> です。API キーは ChatGPT の有料プランとは別で、使った分だけ支払います。
                    </>
                  )}
                </div>
                <div className="brief-box">{opt.env}</div>
              </div>
            ))}
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 'var(--text-small)', color: 'var(--ink-subtle)', lineHeight: 1.7 }}>
            <li>
              モデルを変えるときは <code>ENRICH_MODEL</code> を足します。ほかの OpenAI 互換 API（手元の Ollama など）も使えます（
              <code>docs/features.md</code> を参照）。
            </li>
            <li>
              有効にすると、アイテムの内容（タイトル・本文・メモ・URL）と、AIのプロジェクトの名前・説明、削除した AIのプロジェクトの名前が、選んだサービスに送られます。自分で作ったプロジェクトは送られません。
            </li>
          </ul>
        </>
      )}
    </div>
  );
}
