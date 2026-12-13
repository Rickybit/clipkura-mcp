<img src="web/public/favicon.svg" width="96" height="96" alt="ClipKura">

# ClipKura

[![CI](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Rickybit/clipkura-mcp)](https://github.com/Rickybit/clipkura-mcp/releases/latest)
[![License: MIT](https://img.shields.io/github/license/Rickybit/clipkura-mcp)](LICENSE)

> *kura*（蔵）は日本語で「蔵・倉庫」のこと。気になった投稿や記事をクリップして、蔵にしまっておく道具です。 / *kura* means a storehouse in Japanese.

集めた資料をベースに、プロジェクトの文脈と決定事項をAIエージェントに渡すためのツールです。ツイート・技術記事・GitHubリポジトリ・Hugging Faceモデル・アイデアをローカルのSQLiteに蓄積し、MCPでClaude Code / Antigravity / OpenCode / Codex などのAIエージェントに、プロジェクト単位のブリーフとして渡します。

![ClipKura のホーム画面。左は X の今日のおすすめのカード、右に保管庫の件数と最近保存したもの、下にプロジェクト（架空のサンプルデータ）](docs/images/home.webp)

## About (English)

ClipKura hands the context and decisions of a project to AI agents, backed by the material you collected. It keeps the posts, articles, GitHub repositories, Hugging Face models and ideas you want to keep in a local SQLite database, and gives them to agents such as Claude Code, Cursor or Codex over MCP: as searchable items, and as compact briefs for a project.

- **Runs on your machine.** Node.js **22.16 or later on the 22 line, or 24 or later** (built-in `node:sqlite` with FTS5, no native build) or Docker. Full-text search uses FTS5 trigram, so it works for Japanese.
- **Safe by default.** It listens on `127.0.0.1`; any other address needs an API token. It works well behind `tailscale serve`.
- **Fetches what you clip.** X posts and threads without an account or API key, GitHub repositories, Hugging Face model cards and ordinary web pages. Their photos and page images are saved locally and shown in the web UI.
- **Briefs for agents.** Project briefs pin your decisions, rank items by a focus you write in plain words, stay within a character budget and fence off untrusted text.
- **AI summaries (optional, off by default).** With a Sakura AI Engine token (the same one [sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) uses) or an OpenAI API key, each item gets a short summary and project and tag suggestions; nothing is applied until you approve it.
- **Recommendations (optional, off by default).** Each morning it searches X (through Yahoo! JAPAN's real-time search) with terms made from your tags, projects and favourite authors, and shows a few posts close to your vault, each with the items it resembles. Swipe a card right to save it or left to dismiss it. With AI set up, the AI writes the search terms and picks with reasons.
- **A home screen.** Today's picks, counts by kind and status, the latest items and your projects on one page. It can open with the vault instead.
- **Share pages.** Turn a project or some tags into one read-only HTML file (titles, links, AI summaries; bodies and memos only if you choose), or into an encrypted, time-limited link on your GitHub Pages.
- **Backups.** Full JSON backups and online SQLite snapshots.

The web UI and most of this README are in Japanese. To try it: `npm install`, `npm run seed` (optional fictional sample data, removed automatically once you add an item of your own), `npm run build`, `npm start`, then open http://127.0.0.1:3847. MCP setup is under [AIエージェントとのMCP連携](#aiエージェントとのmcp連携). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## ほかのツールとの違い

資料を貯める道具、AIに記憶を持たせる道具、決定を記録する道具は、それぞれ別の用途に向いています。

| 用途 | 向いているツール |
| --- | --- |
| ブックマークや「後で読む」を網羅的に管理したい（ブラウザ拡張・スマホアプリ・ページ保存） | [Karakeep](https://github.com/karakeep-app/karakeep)、[Linkwarden](https://github.com/linkwarden/linkwarden) |
| AIとの会話から好みや事実を自動で覚えさせたい | [mem0](https://github.com/mem0ai/mem0)、[basic-memory](https://github.com/basicmachines-co/basic-memory) |
| ADR（設計判断の記録）だけをリポジトリで管理したい | [AdrMcp](https://github.com/Atypical-Consulting/AdrMcp) |
| 集めた資料と決定事項を結びつけ、プロジェクト単位のブリーフとしてAIに渡したい | ClipKura |

ClipKura はブックマーク管理の道具でも、エージェントの記憶でもありません。この2つの間にあり、集めた資料と決定事項を結びつけて、プロジェクトの文脈としてAIに渡すための道具です。ブラウザ拡張、PDF の取り込み、ベクトル検索は、意図して範囲外にしているため持ちません。

## 使い方の流れ（例）

1. 気になった記事を `vault_fetch_url` で取得し、`vault_save_item` で保存します。
2. `vault_upsert_project` でプロジェクトを作り、`vault_assign_to_project` でアイテムを役割（reference / architecture など）付きで割り当てます。
3. 方針を決めたら、`vault_record_decision` で根拠のアイテムと一緒に決定事項として記録します。
4. 新しいセッションでエージェントに `vault_get_project_context` を呼ばせると、決定事項が先頭に固定されたブリーフが渡ります。

MCP に対応していないエージェントには、CLI の `export-brief` で CLAUDE.md / AGENTS.md に書き出せます。

## 主な特徴

- Node.js に組み込みの SQLite だけで手元で動き、ネイティブビルドは要りません。Docker でも動きます。日本語の全文検索に対応しています。
- 初期設定では `127.0.0.1` だけで待ち受けます。ほかのアドレスで公開するには API トークンが必要です。
- X の投稿とスレッド（ログインや API キーなし）、GitHub リポジトリ、Hugging Face のモデルカード、一般の Web ページを取得して保存できます。投稿の写真やページの代表画像も手元に保存して、画面に表示します。
- プロジェクトごとに、決定事項を先頭に固定し、日本語で書いた focus に合うアイテムを選んで、文字数の上限内で AI 向けのブリーフにまとめます。
- 任意で、さくらの AI Engine（[sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) と同じトークン）か OpenAI の API キーを設定すると、各アイテムに要約とタグを付け、プロジェクトを提案してもらえます。保管庫のアイテムから新しいプロジェクトの案を作ることもできます。プロジェクトへの追加と作成は承認するまで反映されません（初期設定はオフ）。
- 任意で、保管庫のタグ・プロジェクト・よく保存する投稿者をもとに、毎朝 X の投稿を検索して、保管庫に近いものを数件だけ「今日のおすすめ」として表示できます。ホーム画面のカードは右へスワイプすると保存、左へスワイプすると見送りになります。AI 要約を設定していれば、検索語づくりと選定・理由づけを AI が行います（初期設定はオフ）。
- ホーム画面で、おすすめ・種類と状態ごとの件数・最近保存したもの・プロジェクトをまとめて見渡せます。最初に開く画面は保管庫にも変えられます。
- プロジェクトやタグを選んで、人に渡せる読むだけのページ（HTML ファイル1つ）にまとめられます。本文やメモは選んだときだけ載せます。GitHub Pages を設定すれば、暗号化した期限付きのリンクとしても渡せます。
- JSON の完全バックアップと、SQLite のオンラインスナップショットを取れます。

詳しくは [機能の詳細](docs/features.md) を見てください。

## クイックスタート

必要環境: **Node.js 22.16 以上の 22 系、または 24 以上**（23 系は使えません）

```bash
npm install
npm run seed   # 任意。架空のサンプルデータ41件を入れる
npm run build
npm start      # http://127.0.0.1:3847
```

サンプルデータは、自分のアイテムを1件追加するか自分のデータを取り込むと、自動で削除されます。自分のデータの取り込みとプロジェクトのプリセットは [セットアップ](docs/setup.md) にあります。

## AIエージェントとのMCP連携

同じPCの Claude Code や Cursor からは、ビルド済みのファイルを `node` で直接起動します。`npm run mcp` は使わないでください（`npm run` が標準出力に出すバナーで MCP の通信が壊れます）。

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

`/path/to/clipkura-mcp` は、このリポジトリを置いた場所の絶対パスに置き換えてください。Tailscale を経由するリモート接続とツールの一覧は [MCP 連携](docs/mcp.md) にあります。

## ドキュメント

- [セットアップ](docs/setup.md): サンプルデータ、自分のデータの取り込み、プロジェクトのプリセット
- [MCP 連携](docs/mcp.md): ローカルとリモートの設定、ツールの一覧
- [自宅サーバーでの運用](docs/server.md): Docker、Tailscale、環境変数、バックアップ
- [CLI](docs/cli.md): 取得・検索・ブリーフの書き出し・スナップショット
- [機能の詳細](docs/features.md)
- [開発](docs/development.md): 開発モード、テスト、golden ファイル、CI

## X の投稿の取得について

X の投稿はログインや公式 API を使わず、公開されているページと埋め込み用のデータから取得します。X の仕様が変わると取得できなくなることがあります。取得した投稿や記事の著作権はそれぞれの投稿者にあります。個人の調べもの・メモのための道具として、X をはじめ取得先の利用規約に従い、自己責任で使ってください。取得したデータを再配布しないでください。おすすめ機能（任意）は Yahoo! リアルタイム検索の画面が使う非公式な API で検索するため、同様に仕様変更で止まることがあり、検索語とアカウント名が Yahoo! JAPAN に送られます。

## セキュリティ

脆弱性を見つけたら、公開の Issue ではなく GitHub の非公開の報告から知らせてください。手順と、どこまでを守る設計かは [SECURITY.md](SECURITY.md) に書いてあります。

## ライセンス

[MIT License](LICENSE)

## クレジット

- Xスレッド取得ロジックの原典: [nyanshiba/muse-tan](https://github.com/nyanshiba/muse-tan)（`x_thread.py`、MIT License。原典は nyanshiba の `x-thread`、移植・拡張は Museたん、記事フォールバックは swizardlv）。ライセンス全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
