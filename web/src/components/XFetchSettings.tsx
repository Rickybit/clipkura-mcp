import { useEffect, useState } from 'react';
import { AtSign, Check, Copy, Loader2 } from 'lucide-react';
import type { XFetchStatus } from '../../../src/types';
import { api } from '../api';

const XAPI_ENV = 'X_API_BEARER_TOKEN=<X の Developer Console で発行した Bearer Token>';
const FXTWITTER_ENV = 'ALLOW_FXTWITTER_FALLBACK=true';

interface XFetchSettingsProps {
  copiedId: string;
  onCopy: (id: string, text: string) => void;
}

/** Settings section: the ways X posts are read, which one this server uses, and how to turn the others on. */
export function XFetchSettings({ copiedId, onCopy }: XFetchSettingsProps) {
  const [status, setStatus] = useState<XFetchStatus | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api
      .getXFetchStatus(controller.signal)
      .then(setStatus)
      .catch((err) => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, []);

  const current = !status
    ? ''
    : status.xApi
      ? '今は X API で読みます。'
      : status.fxtwitter
        ? '今は fxtwitter で読みます。'
        : '今は X oEmbed で、本文だけを読みます。';

  return (
    <div className="info-panel">
      <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
        <AtSign size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
        11. X の取り込み
      </h3>
      <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
        X の投稿は次の 3 つの方法のうち、使えるものを上から順に試して読みます。読めなかったときは次の方法に回し、その理由を取得結果の「注意」に書きます。
      </div>

      {error && <div className="alert alert-err">状態を取得できませんでした: {error}</div>}
      {!status && !error && (
        <div className="row" style={{ fontSize: 'var(--text-small)', color: 'var(--ink-tertiary)' }}>
          <Loader2 size={13} className="spin" /> 状態を確認しています…
        </div>
      )}
      {status && <div className="alert alert-ok">{current}</div>}

      <div className="enrich-option">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 'var(--text-base)' }}>1. X API（公式・従量課金）</strong>
          {status && <span className="ai-note">{status.xApi ? '設定済み' : '未設定'}</span>}
        </div>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
          本文、写真、スレッド、引用、長文の投稿を読みます。記事（X Articles）はタイトルと冒頭だけです。投稿を 1 件読むごとに $0.005 かかります（同じ投稿は UTC の 1 日に 1 回だけ）。返信先や引用された投稿も、一緒に読んだ分だけかかります。クレジットは{' '}
          <code>console.x.com</code> で買い、そこで発行した Bearer Token を <code>.env</code> に書いて再起動します。トークンはサーバーの中だけで使い、画面にも MCP にも出しません。
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-sm" onClick={() => onCopy('xapi-env', XAPI_ENV)}>
            {copiedId === 'xapi-env' ? <Check size={13} /> : <Copy size={13} />} コピー
          </button>
        </div>
        <div className="brief-box">{XAPI_ENV}</div>
      </div>

      <div className="enrich-option">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 'var(--text-base)' }}>2. fxtwitter（外部のサービス・無料）</strong>
          {status && <span className="ai-note">{status.fxtwitter ? '使う' : '使わない'}</span>}
        </div>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
          本文、写真、スレッド、引用、長文の投稿、記事の全文を読みます。X の公式のサービスではなく、運営している人の X のアカウントで X を読んでいます。どの投稿を読んだかは
          fxtwitter に伝わります。fxtwitter が止まることもあります。使うときは次の 1 行を <code>.env</code>{' '}
          に書いて再起動します。追加の画面のチェックで、1 件ずつ使うかどうかも選べます。
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-sm" onClick={() => onCopy('fxtwitter-env', FXTWITTER_ENV)}>
            {copiedId === 'fxtwitter-env' ? <Check size={13} /> : <Copy size={13} />} コピー
          </button>
        </div>
        <div className="brief-box">{FXTWITTER_ENV}</div>
      </div>

      <div className="enrich-option">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong style={{ fontSize: 'var(--text-base)' }}>3. X oEmbed（公式・無料）</strong>
          <span className="ai-note">いつも使える</span>
        </div>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-muted)' }}>
          X が埋め込み用に出している情報から、本文と投稿者と日付だけを読みます。写真、スレッドの続き、引用された投稿は取れず、長文の投稿は途中で切れます。設定は要りません。oEmbed で読んで保存した投稿の写真は、あとで X API か fxtwitter を設定すれば、「6. 画像」の取得で足せます。
        </div>
      </div>
    </div>
  );
}
