# AIエージェントとのMCP連携

## 1. 同じPCのClaude Code / Antigravity / Cursorから使うローカル MCP（stdio）

> **重要**: stdio MCP には **`npm run mcp` を使わず**、以下のように `node` を直接起動してください（`npm run` は標準出力にバナーを出力し、MCP JSON-RPCストリームを破損させます）。

ビルド済みのファイルを起動する場合（推奨）は、次のように書きます。
```json
{
  "mcpServers": {
    "clipkura": {
      "command": "node",
      "args": ["/path/to/clipkura-mcp/dist/mcp/stdio.js"]
    }
  }
}
```

TypeScript のまま直接起動する場合は、次のように書きます。
```json
{
  "mcpServers": {
    "clipkura": {
      "command": "node",
      "args": ["--import", "tsx", "/path/to/clipkura-mcp/src/mcp/stdio.ts"]
    }
  }
}
```
※ `/path/to/clipkura-mcp` はこのリポジトリを置いた場所の絶対パスに置き換えてください。
※ `VAULT_DB_PATH` や `.env` は起動時のカレントディレクトリに依存せず、パッケージルートを基準に自動で解決されます。

## 2. Tailscale や自宅サーバーを経由するリモート MCP（Streamable HTTP）

`tailscale serve --bg 3847` を有効化すると、Tailnet 内の HTTPS URL から `/mcp`（ステートレス POST JSON-RPC）へ安全に接続できます。サーバーの立て方は [自宅サーバーでの運用](server.md) にあります。

```json
{
  "mcpServers": {
    "clipkura-remote": {
      "type": "http",
      "url": "https://<tailscale-hostname>.<tailnet>.ts.net/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_VAULT_API_TOKEN>"
      }
    }
  }
}
```

## 主な MCP ツール

すべてのツールに MCP Tool Annotations を付けています。

| ツール名 | 用途 |
|---|---|
| `vault_fetch_url` | Xポスト/スレッド・GitHub・Hugging Face・一般Webを取得＋重複/関連チェック（X の投稿は X API、fxtwitter、X oEmbed の順に試して読み、`data.source` で読んだ方法を返す。`allowFxTwitterFallback` で fxtwitter を使うか選べる。`rawMetadata` 返却） |
| `vault_save_item` | ツイート・記事・アイデアを保存（`rawMetadata`・`pairedIdea`・`updateIfUrlExists` フル更新対応） |
| `vault_update_item` / `vault_delete_item` | 既存アイテムの更新・削除 |
| `vault_search` | 日本語対応FTS5 trigram全文検索（マッチ箇所中心スニペット、`updatedSince` 対応）。AI 検索を有効にしていれば、`mode: "semantic"` で意味の近いアイテムを探せます |
| `vault_get_item` | IDまたはURLから全文・所属プロジェクト・紐づくアイテム一覧を取得。投稿に動画があれば、動画の URL と、保存した動画の場所を `videos` で返す |
| `vault_link_items` / `vault_unlink_items` | アイテム間の型付きリンク作成・解除（解除したリンクが自動リンクで復活しないよう永続的に抑止） |
| `vault_list_projects` / `vault_upsert_project` | プロジェクト一覧・作成・ゴール/制約設定 |
| `vault_assign_to_project` / `vault_remove_from_project` | プロジェクトへのアイテム紐付け・解除 |
| `vault_record_decision` | ADR（決定事項）の記録。根拠アイテムや置き換え対象（`supersedesIds`）を紐付けてプロジェクトの最上位に固定 |
| `vault_get_project_context` | 成果物の精度を高める中心のツール。決定事項のピン留め・日本語 `focus` のランキング・文字数バジェット・インジェクション防御フェンス・未割当候補付きの Markdown ブリーフを生成 |
| `vault_list_tags` | 保管庫統計・タグ一覧 |

MCP を使わないエージェント（Codex など）には、CLI の `export-brief` でブリーフを AGENTS.md や CLAUDE.md に書き出せます（[CLI](cli.md)）。
