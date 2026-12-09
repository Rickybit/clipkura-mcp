<img src="web/public/favicon.svg" width="96" height="96" alt="ClipKura">

# ClipKura

[![CI](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Rickybit/clipkura-mcp)](https://github.com/Rickybit/clipkura-mcp/releases/latest)
[![License: MIT](https://img.shields.io/github/license/Rickybit/clipkura-mcp)](LICENSE)

> *kura*（蔵）は日本語で「蔵・倉庫」のこと。気になった投稿や記事をクリップして、蔵にしまっておく道具です。 / *kura* means a storehouse in Japanese.

ツイート・技術記事・GitHubリポジトリ・Hugging Faceモデル・アイデアをローカルのSQLiteに蓄積し、AIエージェント（Claude Code / Antigravity / Cursor / Codex 等）とMCPで連携して、プロジェクトの成果物の精度を高めるための個人用のナレッジ保管庫です。

![ClipKura の保管庫の画面（架空のサンプルデータ）](docs/images/vault.webp)

## About (English)

ClipKura is a local-first knowledge vault for the posts, articles, GitHub repositories, Hugging Face models and ideas you want to keep. It stores them in a local SQLite database and hands them to AI agents such as Claude Code, Cursor or Codex over MCP: as searchable items, and as compact briefs for a project.

- **Runs on your machine.** Node.js **22.16 or later on the 22 line, or 24 or later** (built-in `node:sqlite` with FTS5, no native build) or Docker. Full-text search uses FTS5 trigram, so it works for Japanese.
- **Safe by default.** It listens on `127.0.0.1`; any other address needs an API token. It works well behind `tailscale serve`.
- **Fetches what you clip.** X posts and threads without an account or API key, GitHub repositories, Hugging Face model cards and ordinary web pages. Their photos and page images are saved locally and shown in the web UI.
- **Briefs for agents.** Project briefs pin your decisions, rank items by a focus you write in plain words, stay within a character budget and fence off untrusted text.
- **AI summaries (optional, off by default).** With a Sakura AI Engine token (the same one [sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) uses) or an OpenAI API key, each item gets a short summary and project and tag suggestions; nothing is applied until you approve it.
- **Share pages.** Turn a project or some tags into one read-only HTML file (titles, links, AI summaries; bodies and memos only if you choose), or into an encrypted, time-limited link on your GitHub Pages.
- **Backups.** Full JSON backups and online SQLite snapshots.

The web UI and most of this README are in Japanese. To try it: `npm install`, `npm run seed` (optional fictional sample data, removed automatically once you add an item of your own), `npm run build`, `npm start`, then open http://127.0.0.1:3847. MCP setup is under [AIエージェントとのMCP連携](#aiエージェントとのmcp連携). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## 主な特徴

- Node.js に組み込みの SQLite だけで手元で動き、ネイティブビルドは要りません。Docker でも動きます。日本語の全文検索に対応しています。
- 初期設定では `127.0.0.1` だけで待ち受けます。ほかのアドレスで公開するには API トークンが必要です。
- X の投稿とスレッド（ログインや API キーなし）、GitHub リポジトリ、Hugging Face のモデルカード、一般の Web ページを取得して保存できます。投稿の写真やページの代表画像も手元に保存して、画面に表示します。
- プロジェクトごとに、決定事項を先頭に固定し、日本語で書いた focus に合うアイテムを選んで、文字数の上限内で AI 向けのブリーフにまとめます。
- 任意で、さくらの AI Engine（[sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) と同じトークン）か OpenAI の API キーを設定すると、各アイテムに要約を付け、プロジェクトやタグを提案させられます。提案は承認するまで反映されません（初期設定はオフ）。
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

X の投稿はログインや公式 API を使わず、公開されているページと埋め込み用のデータから取得します。X の仕様が変わると取得できなくなることがあります。取得した投稿や記事の著作権はそれぞれの投稿者にあります。個人の調べもの・メモのための道具として、X をはじめ取得先の利用規約に従い、自己責任で使ってください。取得したデータを再配布しないでください。

## セキュリティ

脆弱性を見つけたら、公開の Issue ではなく GitHub の非公開の報告から知らせてください。手順と、どこまでを守る設計かは [SECURITY.md](SECURITY.md) に書いてあります。

## ライセンス

[MIT License](LICENSE)

## クレジット

- Xスレッド取得ロジックの原典: [nyanshiba/muse-tan](https://github.com/nyanshiba/muse-tan)（`x_thread.py`、MIT License。原典は nyanshiba の `x-thread`、移植・拡張は Museたん、記事フォールバックは swizardlv）。ライセンス全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
