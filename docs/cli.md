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

# オンライン SQLite スナップショット作成
npm run cli -- snapshot
npm run cli -- snapshot ./data/backups/before-migration.db

# 統計 / JSONバックアップ出力（デフォルト v2、--legacy で旧形式）
npm run cli -- stats
npm run cli -- export > backup-v2.json
npm run cli -- export --legacy > backup-v1.json
```
