import React, { useState } from 'react';
import { Check, Copy, Download, KeyRound, Loader2, Upload } from 'lucide-react';
import { api, getSavedToken, setSavedToken } from '../api';
import type { StartView } from '../hooks/useStartView';
import { copyToClipboard } from '../utils';
import { AiSearchSettings } from './AiSearchSettings';
import { CaptureAutoSaveSettings } from './CaptureAutoSaveSettings';
import { EnrichmentSettings } from './EnrichmentSettings';
import { ImageSettings } from './ImageSettings';
import { RecommendSettings } from './RecommendSettings';
import { ShareLinksSettings } from './ShareLinksSettings';
import { StartViewSettings } from './StartViewSettings';
import { XFetchSettings } from './XFetchSettings';

interface SettingsViewProps {
  onImported: () => void;
  startView: StartView;
  onChangeStartView: (view: StartView) => void;
}

export function SettingsView({ onImported, startView, onChangeStartView }: SettingsViewProps) {
  const [token, setToken] = useState(getSavedToken());
  const [tokenSaved, setTokenSaved] = useState(false);
  const [bootstrapProjects, setBootstrapProjects] = useState(true);
  const [importMsg, setImportMsg] = useState('');
  const [importErr, setImportErr] = useState('');
  const [exportingFormat, setExportingFormat] = useState<'v2' | 'legacy' | null>(null);
  const [copiedId, setCopiedId] = useState('');
  const [copyErr, setCopyErr] = useState('');

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3847';

  const stdioConfig = JSON.stringify(
    {
      mcpServers: {
        'clipkura': {
          command: 'node',
          args: ['/path/to/clipkura-mcp/dist/mcp/stdio.js'],
          env: {
            VAULT_DB_PATH: '/path/to/clipkura-mcp/data/vault.db',
          },
        },
      },
    },
    null,
    2
  );

  // Never leak plaintext API token on screen; always mask with placeholder
  const httpConfig = JSON.stringify(
    {
      mcpServers: {
        'clipkura-remote': {
          type: 'http',
          url: `${origin}/mcp`,
          headers: token.trim()
            ? { Authorization: 'Bearer <YOUR_VAULT_API_TOKEN>' }
            : undefined,
        },
      },
    },
    null,
    2
  );

  const copyText = async (id: string, text: string) => {
    setCopyErr('');
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1600);
    } else {
      setCopyErr('クリップボードへのコピーに失敗しました。コードを手動で選択してコピーしてください。');
    }
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setImportMsg('');
    setImportErr('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importJson(parsed, bootstrapProjects);
      setImportMsg(
        `インポート完了: 新規 ${res.imported} 件 / 重複スキップ ${res.skipped} 件 / 自動リンク ${res.linksCreated} 件 / 新規プロジェクト ${res.projectsCreated} 件`
      );
      onImported();
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : String(err));
    } finally {
      input.value = '';
    }
  };

  const handleDownloadExport = async (format: 'v2' | 'legacy') => {
    setImportMsg('');
    setImportErr('');
    setExportingFormat(format);
    try {
      const { filename } = await api.downloadExport(format);
      setImportMsg(`エクスポートをダウンロードしました: ${filename}`);
    } catch (err) {
      setImportErr(`エクスポート失敗: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleSaveToken = () => {
    setSavedToken(token);
    setTokenSaved(true);
    onImported();
    setTimeout(() => setTokenSaved(false), 1600);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <h2 style={{ margin: 0, fontSize: 20 }}>AIエージェント連携・データ管理</h2>

      {copyErr && <div className="alert alert-err">{copyErr}</div>}

      <div className="info-panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>1. ローカル MCP 連携（stdio：Claude Code / Antigravity / Cursor）</h3>
          <button type="button" className="btn btn-sm" onClick={() => copyText('stdio', stdioConfig)}>
            {copiedId === 'stdio' ? <Check size={13} /> : <Copy size={13} />} コピー
          </button>
        </div>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
          同一マシン上のAIエージェントから直接 SQLite 保管庫へアクセスする場合の設定です。
        </div>
        <div className="brief-box" style={{ maxHeight: 220 }}>
          {stdioConfig}
        </div>
      </div>

      <div className="info-panel">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
            2. Tailscale / 自宅サーバー経由 リモート MCP（Streamable HTTP）
          </h3>
          <button type="button" className="btn btn-sm" onClick={() => copyText('http', httpConfig)}>
            {copiedId === 'http' ? <Check size={13} /> : <Copy size={13} />} コピー
          </button>
        </div>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
          自宅サーバーに移植し、Tailscale（MagicDNS や <code>100.x.x.x</code>）経由で別PCのAIエージェントから接続する場合のエンドポイントです。
          {token.trim() && (
            <>
              {' '}
              セキュリティのためプレビュー内のトークンは <code>&lt;YOUR_VAULT_API_TOKEN&gt;</code> でマスクされています。
            </>
          )}
        </div>
        <div className="brief-box" style={{ maxHeight: 200 }}>
          {httpConfig}
        </div>
      </div>

      <div className="info-panel">
        <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>3. JSONインポート / エクスポート</h3>
        <div style={{ fontSize: 'var(--text-small)', color: 'var(--ink-subtle)' }}>
          プロジェクト・リンク・ステータスを含めて、JSON で丸ごとバックアップ・復元できます。URL が重複するアイテムは自動でスキップし、本文中の URL 参照からアイテム間のリンクも自動で作ります。
        </div>
        <label className="row" style={{ fontSize: 'var(--text-small)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={bootstrapProjects}
            onChange={(e) => setBootstrapProjects(e.target.checked)}
          />
          タグ・メモから初期プロジェクトも自動グルーピングする
        </label>
        <div className="row-wrap">
          <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
            <Upload size={14} /> JSONファイルを取り込む
            <input type="file" accept=".json,application/json" hidden onChange={handleFileImport} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={exportingFormat !== null}
            onClick={() => void handleDownloadExport('v2')}
          >
            {exportingFormat === 'v2' ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
            JSONファイルに書き出す
          </button>
        </div>
        {importMsg && <div className="alert alert-ok">{importMsg}</div>}
        {importErr && <div className="alert alert-err">{importErr}</div>}
      </div>

      <EnrichmentSettings copiedId={copiedId} onCopy={(id, text) => void copyText(id, text)} />

      <ShareLinksSettings copiedId={copiedId} onCopy={(id, text) => void copyText(id, text)} />

      <ImageSettings />

      <RecommendSettings copiedId={copiedId} onCopy={(id, text) => void copyText(id, text)} />

      <StartViewSettings value={startView} onChange={onChangeStartView} />

      <CaptureAutoSaveSettings />

      <AiSearchSettings copiedId={copiedId} onCopy={(id, text) => void copyText(id, text)} />

      <XFetchSettings copiedId={copiedId} onCopy={(id, text) => void copyText(id, text)} />

      <div className="info-panel">
        <h3 style={{ margin: 0, fontSize: 'var(--text-heading)' }}>
          <KeyRound size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          APIトークン設定（任意・サーバー側で <code>VAULT_API_TOKEN</code> を設定した場合）
        </h3>
        <div className="row">
          <input
            className="input"
            type="password"
            placeholder="Bearer Token（未設定なら空欄のまま）"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <button type="button" className="btn" onClick={handleSaveToken}>
            {tokenSaved ? '保存済み' : 'ブラウザに保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
