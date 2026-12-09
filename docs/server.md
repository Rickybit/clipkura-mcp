# 自宅サーバーでの運用

## Docker と Tailscale での HTTPS 運用

```bash
# 1. 環境変数ファイルを作成し、VAULT_API_TOKEN を設定（必須または明示オプトイン）
cp .env.example .env
# 例: openssl rand -hex 32 でトークンを生成して VAULT_API_TOKEN に設定
# ※ docker-compose.yml はコンテナ内で HOST=0.0.0.0 を使うため、
#    VAULT_API_TOKEN が空かつ ALLOW_UNAUTHENTICATED_LAN=false のままだと
#    安全起動ガードにより意図的に起動を拒否します。
#    （127.0.0.1:3847 バインド＋tailscale serve 限定運用で認証を省略する場合のみ
#     ALLOW_UNAUTHENTICATED_LAN=true を明示設定してください）

# 2. Dockerで常駐起動（ホスト側は 127.0.0.1:3847 のみにバインド、UFWバイパス回避）
docker compose up -d --build

# 3. Tailscale経由でHTTPS公開（Tailnet内限定・暗号化＆クリップボードAPI対応）
tailscale serve --bg 3847
```

リモートの MCP の設定は [MCP 連携](mcp.md#2-tailscale-や自宅サーバーを経由するリモート-mcpstreamable-http) にあります。

## 主な環境変数

| 変数名 | デフォルト | 説明 |
|---|---|---|
| `HOST` | `127.0.0.1` | バインドアドレス。非ループバック指定時は `VAULT_API_TOKEN` 必須 |
| `PORT` | `3847` | 待受ポート |
| `VAULT_API_TOKEN` | (空) | `/api/*`・`/mcp`・`/media/*` の認証トークン（`Bearer` / `X-Vault-Token`） |
| `ALLOWED_ORIGINS` | (空) | クロスオリジン許可リスト（カンマ区切り、`*` は不可） |
| `ALLOW_UNAUTHENTICATED_LAN` | `false` | 非ループバック＋未認証起動の明示的オプトイン（Docker の `127.0.0.1:3847` + `tailscale serve` 運用時のみ検討） |
| `ALLOW_FXTWITTER_FALLBACK` | `false` | X公式エンドポイント失敗時の `api.fxtwitter.com` フォールバック許可 |

## バックアップとスナップショット

- REST API
  - `GET /api/export`（または `?format=v2`）: プロジェクト・リンク・抑止ルール込みの v2 完全JSONバックアップ
  - `GET /api/export?format=legacy`: レガシー互換（v1）JSONエクスポート
  - `POST /api/import`: v1 / v2 両対応の原子的リストア（最大15MB）
  - `POST /api/backup/snapshot`: `data/backups/vault-<timestamp>.db` へオンラインSQLiteスナップショット作成
- CLI からも同じことができます（[CLI](cli.md)）。
- 別のマシンへ引っ越すときは、`data/vault.db`（と必要なら `data/media/`）をコピーするだけで移行できます。
