<img src="web/public/favicon.svg" width="96" height="96" alt="ClipKura">

# ClipKura

[![CI](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml)

> *kura*（蔵）は日本語で「蔵・倉庫」のこと。気になった投稿や記事をクリップして、蔵にしまっておく道具です。 / *kura* means a storehouse in Japanese.

ツイート・技術記事・GitHubリポジトリ・Hugging Faceモデル・アイデアをローカルSQLiteに蓄積し、**AIエージェント（Claude Code / Antigravity / Cursor / Codex 等）とMCP連携してプロジェクト成果物の精度を高める**ためのパーソナルナレッジ保管庫です。

![ClipKura の保管庫の画面（架空のサンプルデータ）](docs/images/vault.webp)

## About (English)

ClipKura is a local-first knowledge vault for the posts, articles, GitHub repositories, Hugging Face models and ideas you want to keep. It stores them in a local SQLite database and hands them to AI agents such as Claude Code, Cursor or Codex over MCP: as searchable items, and as compact briefs for a project.

- **Runs on your machine.** Node.js **22.16 or later on the 22 line, or 24 or later** (built-in `node:sqlite` with FTS5, no native build) or Docker. Full-text search uses FTS5 trigram, so it works for Japanese.
- **Safe by default.** It listens on `127.0.0.1`; any other address needs an API token. It works well behind `tailscale serve`.
- **Fetches what you clip.** X posts and threads without an account or API key, GitHub repositories, Hugging Face model cards and ordinary web pages.
- **Briefs for agents.** Project briefs pin your decisions, rank items by a focus you write in plain words, stay within a character budget and fence off untrusted text.
- **Backups.** Full JSON backups and online SQLite snapshots.

The web UI and most of this README are in Japanese. To try it: `npm install`, `npm run seed` (optional fictional sample data, removed automatically once you add an item of your own), `npm run build`, `npm start`, then open http://127.0.0.1:3847. MCP setup is under [AIエージェントとのMCP連携](#aiエージェントとのmcp連携). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## 主な特徴

- **ローカル完結・ポータブル構成**: Node 22.16+（22 系）または 24+ 組み込みの `node:sqlite`（ネイティブビルド不要）＋日本語対応の **FTS5 trigram全文検索**。MacでもLinux自宅サーバーでもDockerでもそのまま動きます。
- **セキュアなデフォルト & Tailscale HTTPS 運用**:
  - デフォルトは `HOST=127.0.0.1`（ループバック限定）。認証なしで `0.0.0.0` に公開しようとすると起動をブロックします。
  - `tailscale serve --bg 3847` で Tailnet 内限定 HTTPS 公開することで、**通信の暗号化**と**ブラウザのクリップボードAPI動作**を両立できます。
  - `VAULT_API_TOKEN` 設定時は `/api/*`・`/mcp`・`/media/*` をすべて定数時間比較（`Authorization: Bearer` / `X-Vault-Token`）で保護し、`/api/health` も未認証時は統計情報を漏らしません。
  - `ALLOWED_ORIGINS` ベースの厳格な CORS / Origin 検証（DNSリバインディング・CSRF対策）と、SSRF対策済みフェッチャーを標準搭載しています。
- **Xツイート／スレッド取得エンジン（`nyanshiba/muse-tan` 移植＋改良）**:
  - ブラウザ・ログイン・公式APIキー不要で公開ポスト・自己スレッド・引用連鎖・返信・長文（Note Tweet）・X Article全文を取得
  - 他者ツイートへの返信時に会話ツリーを正しく分離、`api.fxtwitter.com` フォールバックはプライバシー保護のため明示オプトイン（デフォルトOFF）
  - GitHubリポジトリ（メタ情報・README・`/tree`/`/releases`/`/issues`）やHugging Faceモデルカード、一般Web記事（Shift_JIS/EUC-JP対応）の自動取得に対応
- **プロジェクト＆高精度 AI コンテキスト生成**:
  - 日本語自然文 `focus` の `Intl.Segmenter` 分かち書き＋FTS5 BM25スコアリング、決定事項（ADR）のピン留め、`[SUPERSEDED]` 除外、プロンプトインジェクション対策の `<<<UNTRUSTED_VAULT_ITEM ...>>>` フェンス、文字数バジェット制御、未割当候補の自動提案を備えています。
- **完全バックアップ（v2）＆オンラインスナップショット**:
  - アイテム・タグ・プロジェクト・割当・リンク・自動リンク抑止ルールまで丸ごと保存／原子復元できる **v2 フルバックアップ** と、`VACUUM INTO` によるオンライン SQLite スナップショットに対応。

![プロジェクトの一覧。アイテムを役割ごとに束ね、AI エージェント向けのブリーフにまとめる（架空のサンプルデータ）](docs/images/projects.webp)

---

## クイックスタート

必要環境: **Node.js 22.16 以上の 22 系、または 24 以上**（全文検索に使う FTS5 が `node:sqlite` に入ったのがこのバージョンからのため。23 系は使えません）

```bash
# 1. 依存関係インストール
npm install

# 2. （任意）初期プロジェクトのプリセットを用意（見本をコピーして編集）
cp data/presets.example.json data/presets.json

# 3. （任意）サンプルデータ41件（data/seed/sample-export.json）をSQLiteへ取り込み＋初期プロジェクト構築
npm run seed

# 4. サーバー＋Web UIビルド
npm run build

# 5. 起動（デフォルト: http://127.0.0.1:3847）
npm start
```

サンプルデータは動作確認用の架空のデータです（タイトル・本文・メモ・投稿者・URL はすべて作りもの）。テストと golden ファイルもこのデータを使います。

サンプルのアイテムは、自分のアイテムを1件追加するか（Web UI・MCP・API のどれからでも）、自分のデータを取り込むと、自動で削除されます。タグ・リンク・プロジェクトへの割り当てもあわせて消えますが、プロジェクト自体はプリセットから作られたものなので残ります。サンプルは、自分のアイテムがまだない保管庫にだけ取り込めます。

自分のエクスポートやバックアップ（`npm run cli -- export` の出力、旧形式も可）から取り込むときは、ファイルを指定します。`data/seed/initial-export.json` は git に含めない設定にしてあるので、個人のデータはここに置けます。
```bash
npm run seed -- data/seed/initial-export.json
```

### プロジェクトのプリセット（`data/presets.json`、任意）

取り込み時（`npm run seed`、または `bootstrapProjects` を付けたインポート）に作る初期プロジェクト、アイテムをプロジェクトへ割り当てるときのロール推定ルール、X の投稿を取得したときに提案するタグは、`data/presets.json` に書きます。このファイルは個人の設定なので git には含めません。書式は `data/presets.example.json` を見てください。

- `projects`: 作成するプロジェクト。`matchTags`（大文字小文字は区別しない）か `matchMemo`（メモに対する正規表現）に合うアイテムを割り当てます。既にあるプロジェクトは上書きしません。
- `roleRules`: 上から順に試し、最初に合ったルールのロールにします。条件は `kinds`・`tags`・`memo` のどれか一つに合えば成立です。どれにも合わなければ `defaultRole` になります。
- `tweetTagRules`: X の投稿を取得したとき、保存用の下書き（タイトル・本文・外部リンク）に `match` が合えば `tag` を提案します。合ったルールはすべて、書いた順に足します。GitHub と Hugging Face のタグは、リンク先を見て取得処理が付けます。Web ページの下書きには使いません。
- 正規表現は `{ "pattern": "...", "flags": "i" }` で書きます。フラグに使えるのは `i` `m` `s` `u` です。
- 書かなかった項目は組み込みの既定値を使います。既定値には初期プロジェクトがなく、ロール推定ルールは見本と同じです。投稿のタグは一般的な話題（MCP・ローカルLLM・Rust）だけです。見本には、これに自作キーボード・ZMK・家庭菜園を加えてあります。ファイルがなければ、すべて既定値になります。
- ファイルの書式が正しくないと、起動時にエラーになります（設定の誤りに気づかないまま既定値で動くことを防ぐため）。
- 置き場所は `VAULT_PRESETS_PATH` で変えられます。

開発モード（ホットリロード）で動かす場合:
```bash
npm run dev      # API & MCPサーバー (.env の PORT。未設定なら 127.0.0.1:3847)
npm run dev:web  # Vite開発サーバー (127.0.0.1:5173 -> .env の PORT へプロキシ。VAULT_API_TARGET で上書き可)
```

変更の検証:
```bash
npm run verify             # 型チェック（テスト・Web・vite.config 含む）→ ビルド → テスト
npm run test:update-golden # golden ファイルを再生成（意図した変更のときだけ。git diff で確認）
```
`src/**/__golden__/` には、プロジェクトブリーフ（`buildProjectContext`）の Markdown と選定結果、検索の順位・スコア・スニペット、MCP の公開仕様（ツール・リソース・プロンプト）の現在の出力が入っています。時刻は固定して生成しています。日本語の分かち書きや bm25 は Node の実行環境に依存するので、ブリーフと検索の golden は `src/testing/golden.ts` の `GOLDEN_NODE_MAJOR`（今は Node 26）でだけ比べ、ほかのメジャーバージョンでは飛ばします。Node のメジャーを上げたら、再生成して差分を確認し、`GOLDEN_NODE_MAJOR` と CI の対象バージョンを更新してください。

GitHub Actions（`.github/workflows/ci.yml`）は、main への push と pull request のたびに Node 22.16.0・24・26 で `npm run verify` を実行し、Docker イメージをビルドして起動できるかも確かめます。

---

## AIエージェントとのMCP連携

### 1. ローカル MCP（stdio）— 同じPCのClaude Code / Antigravity / Cursor用

> **重要**: stdio MCP には **`npm run mcp` を使わず**、以下のように `node` を直接起動してください（`npm run` は標準出力にバナーを出力し、MCP JSON-RPCストリームを破損させます）。

ビルド済み（推奨）:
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

TypeScript のまま直接起動する場合:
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
※ `/path/to/clipkura-mcp` は、このリポジトリを置いた場所の絶対パスに置き換えてください。
※ `VAULT_DB_PATH` や `.env` は起動時のカレントディレクトリに依存せず、パッケージルート基準で自動解決されます。

### 2. Tailscale / 自宅サーバー経由 リモート MCP（Streamable HTTP）

`tailscale serve --bg 3847` を有効化すると、Tailnet 内の HTTPS URL から `/mcp`（ステートレス POST JSON-RPC）へ安全に接続できます。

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

### 提供している主な MCP ツール（全ツールに MCP Tool Annotations 付き）

| ツール名 | 用途 |
|---|---|
| `vault_fetch_url` | Xポスト/スレッド・GitHub・Hugging Face・一般Webを取得＋重複/関連チェック（`allowFxTwitterFallback` オプトイン可、`rawMetadata` 返却） |
| `vault_save_item` | ツイート・記事・アイデアを保存（`rawMetadata`・`pairedIdea`・`updateIfUrlExists` フル更新対応） |
| `vault_update_item` / `vault_delete_item` | 既存アイテムの更新・削除 |
| `vault_search` | 日本語対応FTS5 trigram全文検索（マッチ箇所中心スニペット、`updatedSince` 対応） |
| `vault_get_item` | IDまたはURLから全文・所属プロジェクト・紐づくアイテム一覧を取得 |
| `vault_link_items` / `vault_unlink_items` | アイテム間の型付きリンク作成・解除（解除時は自動リンク再復活を永続抑止） |
| `vault_list_projects` / `vault_upsert_project` | プロジェクト一覧・作成・ゴール/制約設定 |
| `vault_assign_to_project` / `vault_remove_from_project` | プロジェクトへのアイテム紐付け・解除 |
| `vault_record_decision` | **ADR（決定事項）記録**: 根拠アイテムや置き換え対象（`supersedesIds`）を紐付けてプロジェクト最上位に固定 |
| `vault_get_project_context` | **成果物精度向上の核**: 決定事項ピン留め・日本語 `focus` ランキング・文字数バジェット・インジェクション防御フェンス・未割当候補付きMarkdownブリーフを生成 |
| `vault_list_tags` | 保管庫統計・タグ一覧 |

---

## 自宅サーバーへの移植 & Tailscale HTTPS 運用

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

主な環境変数:

| 変数名 | デフォルト | 説明 |
|---|---|---|
| `HOST` | `127.0.0.1` | バインドアドレス。非ループバック指定時は `VAULT_API_TOKEN` 必須 |
| `PORT` | `3847` | 待受ポート |
| `VAULT_API_TOKEN` | (空) | `/api/*`・`/mcp`・`/media/*` の認証トークン（`Bearer` / `X-Vault-Token`） |
| `ALLOWED_ORIGINS` | (空) | クロスオリジン許可リスト（カンマ区切り、`*` は不可） |
| `ALLOW_UNAUTHENTICATED_LAN` | `false` | 非ループバック＋未認証起動の明示的オプトイン（Docker の `127.0.0.1:3847` + `tailscale serve` 運用時のみ検討） |
| `ALLOW_FXTWITTER_FALLBACK` | `false` | X公式エンドポイント失敗時の `api.fxtwitter.com` フォールバック許可 |

---

## バックアップ & スナップショット

- **REST API**:
  - `GET /api/export`（または `?format=v2`）: プロジェクト・リンク・抑止ルール込みの **v2 完全JSONバックアップ**
  - `GET /api/export?format=legacy`: レガシー互換（v1）JSONエクスポート
  - `POST /api/import`: v1 / v2 両対応の原子的リストア（最大15MB）
  - `POST /api/backup/snapshot`: `data/backups/vault-<timestamp>.db` へオンラインSQLiteスナップショット作成
- **引っ越し**: `data/vault.db`（と必要なら `data/media/`）をコピーするだけで別マシンへ移行できます。

---

## CLIの使い方

```bash
# Xツイートや記事を取得して確認（FxTwitterフォールバックを使う場合は --fxtwitter）
npm run cli -- fetch https://x.com/example_maker/status/2100000000000000017
npm run cli -- fetch https://x.com/example_maker/status/2100000000000000017 --fxtwitter

# 検索（マッチ箇所スニペット付き）
npm run cli -- search 家庭菜園 水やり

# プロジェクトのAI向けブリーフ出力
npm run cli -- brief keyboard キーマップ レイヤー

# Codex / 非MCPエージェント向けに AGENTS.md / CLAUDE.md へ直接書き出し
npm run cli -- export-brief keyboard "キーマップとレイヤーの実装" --out ./AGENTS.md

# オンライン SQLite スナップショット作成
npm run cli -- snapshot
npm run cli -- snapshot ./data/backups/before-migration.db

# 統計 / JSONバックアップ出力（デフォルト v2、--legacy で旧形式）
npm run cli -- stats
npm run cli -- export > backup-v2.json
npm run cli -- export --legacy > backup-v1.json
```

## X の投稿の取得について

X の投稿は、ログインや公式 API を使わず、公開されているページと埋め込み用のデータから取得します。X の仕様が変わると取得できなくなることがあります。取得した投稿や記事の著作権はそれぞれの投稿者にあります。個人の調べもの・メモのための道具として、X をはじめ取得先の利用規約に従い、自己責任で使ってください。取得したデータを再配布しないでください。

## セキュリティ

脆弱性を見つけたら、公開の Issue ではなく、GitHub の非公開の報告から知らせてください。手順と、どこまでを守る設計かは [SECURITY.md](SECURITY.md) に書いてあります。

## ライセンス

[MIT License](LICENSE)

## クレジット

- Xスレッド取得ロジックの原典: [nyanshiba/muse-tan](https://github.com/nyanshiba/muse-tan) (`x_thread.py`, MIT License — 原典 `x-thread` by nyanshiba、移植・拡張 by Museたん、記事フォールバック by swizardlv)。ライセンス全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
