<img src="web/public/favicon.svg" width="96" height="96" alt="ClipKura">

# ClipKura

日本語 | [English](README.en.md)

[![CI](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Rickybit/clipkura-mcp/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Rickybit/clipkura-mcp)](https://github.com/Rickybit/clipkura-mcp/releases/latest)
[![License: MIT](https://img.shields.io/github/license/Rickybit/clipkura-mcp)](LICENSE)

> 名前の「クラ」はものをしまう「蔵」のこと。気になった投稿や記事をクリップして、蔵にしまっておく道具です。

集めた資料をベースに、プロジェクトの文脈と決定事項をAIエージェントに渡すためのツールです。ツイート・技術記事・GitHubリポジトリ・Hugging Faceモデル・アイデアをローカルのSQLiteに蓄積し、MCPでClaude Code / Antigravity / OpenCode / Codex などのAIエージェントに、プロジェクト単位のブリーフとして渡します。

![ClipKura のホーム画面。左は X の今日のおすすめのカード、右に保管庫の件数と最近保存したもの、下にプロジェクト（架空のサンプルデータ）](docs/images/home.webp)

## ほかのツールとの違い

資料を貯める道具、AIに記憶を持たせる道具、決定を記録する道具は、それぞれ別の用途に向いています。

| 用途 | 向いているツール |
| --- | --- |
| ブックマークや「後で読む」を網羅的に管理したい（ブラウザ拡張・スマホアプリ・ページ保存） | [Karakeep](https://github.com/karakeep-app/karakeep)、[Linkwarden](https://github.com/linkwarden/linkwarden) |
| AIとの会話から好みや事実を自動で覚えさせたい | [mem0](https://github.com/mem0ai/mem0)、[basic-memory](https://github.com/basicmachines-co/basic-memory) |
| ADR（設計判断の記録）だけをリポジトリで管理したい | [AdrMcp](https://github.com/Atypical-Consulting/AdrMcp) |
| 集めた資料と決定事項を結びつけ、プロジェクト単位のブリーフとしてAIに渡したい | ClipKura |

ClipKura はブックマーク管理の道具でも、エージェントの記憶でもありません。この2つの間にあり、集めた資料と決定事項を結びつけて、プロジェクトの文脈としてAIに渡すための道具です。ブラウザ拡張と PDF の取り込みは意図して範囲外にしているため持ちません。

## 使い方の流れ（例）

1. 気になった記事を `vault_fetch_url` で取得し、`vault_save_item` で保存します。
2. `vault_upsert_project` でプロジェクトを作り、`vault_assign_to_project` でアイテムを役割（reference / architecture など）付きで割り当てます。
3. 方針を決めたら、`vault_record_decision` で根拠のアイテムと一緒に決定事項として記録します。
4. 新しいセッションでエージェントに `vault_get_project_context` を呼ばせると、決定事項が先頭に固定されたブリーフが渡ります。

MCP に対応していないエージェントには、CLI の `export-brief` で CLAUDE.md / AGENTS.md に書き出せます。

## 主な特徴

- Node.js に組み込みの SQLite だけで手元で動き、ネイティブビルドは要りません。Docker でも動きます。日本語の全文検索に対応しています。
- 初期設定では `127.0.0.1` だけで待ち受けます。ほかのアドレスで公開するには API トークンが必要です。
- X の投稿とスレッド（初期設定では本文だけ。X API か fxtwitter を設定すると写真やスレッドも）、GitHub リポジトリ、Hugging Face のモデルカード、一般の Web ページを取得して保存できます。投稿の写真やページの代表画像も手元に保存して、画面に表示します。
- プロジェクトごとに、決定事項を先頭に固定し、日本語で書いた focus に合うアイテムを選んで、文字数の上限内で AI 向けのブリーフにまとめます。
- 任意で、さくらの AI Engine（[sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) と同じトークン）か OpenAI の API キーを設定すると、各アイテムに要約とタグを付け、AI が「AIのプロジェクト」を作ってアイテムをテーマごとにまとめます。自分で作ったプロジェクトには AI は手を出しません（初期設定はオフ）。
- 任意で、自分で用意した埋め込みサーバー（OpenAI 互換の API）を設定すると、「AI 検索」で書いた言葉と意味の近いアイテムを探せます。同じ言葉が入っていなくても見つかり、キーワードでも当たるものは上に来ます。Jetson の GPU で日本語向けのモデル Ruri v3 を動かす構成を [embed-server](embed-server/README.md) に用意しています（初期設定はオフ）。
- 任意で、保管庫のタグ・プロジェクト・よく保存する投稿者をもとに、毎朝 X の投稿を検索して、保管庫に近いものを数件だけ「今日のおすすめ」として表示できます。ホーム画面のカードは右へスワイプすると保存、左へスワイプすると見送りになります。AI 要約を設定していれば、検索語づくりと選定・理由づけを AI が行います（初期設定はオフ）。
- ホーム画面で、おすすめ・種類と状態ごとの件数・最近保存したもの・プロジェクトをまとめて見渡せます。最初に開く画面は保管庫にも変えられます。
- プロジェクト・タグ・検索結果（キーワード検索と AI 検索）を選んで、人に渡せる読むだけのページ（HTML ファイル1つ）にまとめられます。本文やメモは選んだときだけ載せます。GitHub Pages を設定すれば、暗号化した期限付きのリンクとしても渡せます。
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
- [埋め込みサーバー](embed-server/README.md): AI 検索で使うサーバーを Jetson に立てる手順
- [開発](docs/development.md): 開発モード、テスト、golden ファイル、CI

## X の投稿の取得について

X の投稿は、X API のトークンを設定していれば X API で、設定していなければ X が埋め込み用に出している情報（oEmbed）から読みます。oEmbed では本文、投稿者、日付だけが取れます。写真やスレッドも取りたいときは、外部のサービスの fxtwitter を使うよう設定できます（初期設定はオフ。どの投稿を読んだかが fxtwitter に伝わります）。詳しくは [機能の詳細](docs/features.md#x-の投稿の取り込み) にあります。X の仕様が変わると取得できなくなることがあります。取得した投稿や記事の著作権はそれぞれの投稿者にあります。個人の調べもの・メモのための道具として、X をはじめ取得先の利用規約に従い、自己責任で使ってください。取得したデータを再配布しないでください。おすすめ機能（任意）は Yahoo! リアルタイム検索の画面が使う非公式な API で検索するため、同様に仕様変更で止まることがあり、検索語とアカウント名が Yahoo! JAPAN に送られます。

## セキュリティ

脆弱性を見つけたら、公開の Issue ではなく GitHub の非公開の報告から知らせてください。手順と、どこまでを守る設計かは [SECURITY.md](SECURITY.md) に書いてあります。

## ライセンス

[MIT License](LICENSE)

## クレジット

- X の取得結果の書式（digest）と写真の保存の原典: [nyanshiba/muse-tan](https://github.com/nyanshiba/muse-tan)（`x_thread.py`、MIT License。原典は nyanshiba の `x-thread`、移植・拡張は Museたん、記事フォールバックは swizardlv）。X を読む方法は 2026 年 12 月に書き直しました。ライセンス全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) にあります。
