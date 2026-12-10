# CLIの使い方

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

# 共有ページ（読むだけの HTML ファイル）を作る
npm run cli -- share project keyboard                     # プロジェクトから
npm run cli -- share tag QMK キーマップ --out ./share.html  # タグから（複数なら全部付いたもの）
#   --imported-body 取り込んだ記事・ポストの本文も載せる / --memo 自分のメモも載せる
#   --no-idea-body アイデアの本文を外す / --title / --note ページの最初に載せるひとこと
#   --publish --days 7  ファイルの代わりに期限付きリンクを作る（SHARE_* を設定したとき）
npm run cli -- share list            # 作ったリンクの一覧
npm run cli -- share revoke <id>     # リンクを取り消す（GitHub から消す）
npm run cli -- share cleanup         # 期限切れのページを今すぐ消す

# AI 要約と提案（.env で ENRICH_* を設定したとき）
npm run cli -- enrich            # 待ち・完了・失敗の件数
npm run cli -- enrich 42         # #42 をいま処理する
npm run cli -- enrich all        # まだ要約のないアイテム（と失敗したもの）をまとめて処理する
npm run cli -- propose           # プロジェクトに入っていないアイテムから新しいプロジェクトの案を作る（--all で全アイテム）
npm run cli -- propose list      # 決めていない案の一覧（作成・見送りは Web 画面のプロジェクトから）
npm run cli -- recommend         # X を検索して今日のおすすめを作る（--regenerate で AI に検索語を作り直させる）
npm run cli -- recommend list    # いまのおすすめの一覧（保存・見送りは Web 画面の保管庫から）

# オンライン SQLite スナップショット作成
npm run cli -- snapshot
npm run cli -- snapshot ./data/backups/before-migration.db

# 統計 / JSONバックアップ出力（デフォルト v2、--legacy で旧形式）
npm run cli -- stats
npm run cli -- export > backup-v2.json
npm run cli -- export --legacy > backup-v1.json
```
