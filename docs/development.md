# 開発

## 開発モード

ホットリロードで動かすときは、次を実行します。
```bash
npm run dev      # API & MCPサーバー (.env の PORT。未設定なら 127.0.0.1:3847)
npm run dev:web  # Vite開発サーバー (127.0.0.1:5173 -> .env の PORT へプロキシ。VAULT_API_TARGET で上書き可)
```

## 変更の検証

変更を検証するときは、次を実行します。
```bash
npm run verify             # 型チェック（テスト・Web・vite.config 含む）→ ビルド → テスト
npm run test:update-golden # golden ファイルを再生成（意図した変更のときだけ。git diff で確認）
```

## golden ファイル

`src/**/__golden__/` にはプロジェクトブリーフ（`buildProjectContext`）の Markdown と選定結果、検索の順位・スコア・スニペット、MCP の公開仕様（ツール・リソース・プロンプト）の現在の出力が入っています。時刻は固定して生成しています。日本語の分かち書きや bm25 は Node の実行環境に依存するので、ブリーフと検索の golden は `src/testing/golden.ts` の `GOLDEN_NODE_MAJOR`（今は Node 26）でだけ比べ、ほかのメジャーバージョンでは飛ばします。Node のメジャーバージョンを上げたら、golden を再生成して差分を確認し、`GOLDEN_NODE_MAJOR` と CI の対象バージョンを更新してください。

## CI

GitHub Actions（`.github/workflows/ci.yml`）は、main への push と pull request のたびに Node 22.16.0・24・26 で `npm run verify` を実行し、Docker イメージをビルドして起動できるかも確かめます。
