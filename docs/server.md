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
| `X_API_BEARER_TOKEN` | (空) | X API（公式・従量課金）の Bearer Token。設定すると、X の投稿をまず X API で読む（[機能の詳細](features.md#x-の投稿の取り込み)）。トークンはサーバーの中だけで使う |
| `ALLOW_FXTWITTER_FALLBACK` | `false` | X API を設定していないときや X API で読めなかったときに、外部の `api.fxtwitter.com` で写真、スレッド、引用、長文も読む。`false` なら X oEmbed（本文のみ）で読む |
| `FETCH_IMAGES` | `true` | 保存した投稿の写真とページの代表画像を `MEDIA_DIR` に保存して表示する（[機能の詳細](features.md#画像の保存と表示)） |
| `FETCH_VIDEOS` | `false` | X の投稿にある動画も、小さいサイズで `MEDIA_DIR` に保存する（[機能の詳細](features.md#動画の保存任意)） |
| `VIDEO_MAX_SECONDS` | `60` | 保存する動画の長さの上限（秒、1〜600）。これより長い動画はサムネイルだけを保存する |
| `BRIEF_DECISION_STALE_DAYS` | `90` | ブリーフで、この日数以上更新していない決定事項と、決定後に根拠が更新された決定事項に注意を付ける。0 で日数の注意だけを無効にする |
| `MEDIA_DIR` | `./data/media` | 画像の保存先 |
| `ENRICH_ENABLED` | `false` | AI による要約と AIのプロジェクト（[機能の詳細](features.md#ai-による要約と-aiのプロジェクト任意初期設定はオフ)）。有効にするとアイテムの内容が接続先に送られます |
| `ENRICH_PROVIDER` | (空) | `sakura`（さくらの AI Engine）または `openai`。この2つは接続先とモデルが自動で決まります。ほかの OpenAI 互換 API は `custom` |
| `ENRICH_API_KEY` | (空) | API キー（さくらは [sakura-subagent-mcp](https://github.com/Rickybit/sakura-subagent-mcp) の `SAKURA_AI_TOKEN` と同じトークン） |
| `ENRICH_MODEL` | (空) | モデルを変えるときだけ（初期値: sakura は `preview/DeepSeek-V4.1-Flash-1017`、openai は `gpt-6-luna`）。`custom` では必須 |
| `ENRICH_API_BASE_URL` | (空) | `custom` のときの API の URL（例: `http://127.0.0.1:11434/v1`）。https のみ（`127.0.0.1` / `localhost` は http も可） |
| `ENRICH_AUTO_APPLY_TAGS` | `true` | AI が選んだタグを承認なしで付ける（2件以上で外したタグは承認制）。`false` にするとタグもプロジェクトと同じく承認制 |
| `SHARE_ENABLED` | `false` | 共有ページを期限付きリンクとして GitHub Pages に置く（[機能の詳細](features.md#期限付きリンクgithub-pages)） |
| `SHARE_GITHUB_REPO` | (空) | 置き場所の公開リポジトリ（`owner/repository`） |
| `SHARE_GITHUB_TOKEN` | (空) | そのリポジトリだけに Contents: Read and write を許した fine-grained トークン |
| `SHARE_GITHUB_BRANCH` | `main` | Pages が配信しているブランチ |
| `SHARE_PAGES_URL` | (自動) | サイトの URL。`https://<owner>.github.io/<repository>/` 以外（独自ドメインなど）のときだけ |
| `ENRICH_POLL_INTERVAL_SECONDS` | `10` | 処理待ちのアイテムを確認する間隔 |
| `ENRICH_MAX_INPUT_CHARS` | `12000` | AI に渡す本文の最大文字数 |
| `ENRICH_MAX_TOKENS` | `8192` | 1回の応答の最大トークン数（推論モデルは考える分も含む）。今あるアイテムから AIのプロジェクトを作るときは、この値が 16000 より小さくても 16000 を使います |
| `ENRICH_TIMEOUT_SECONDS` | `180` | 1回の呼び出しのタイムアウト。今あるアイテムから AIのプロジェクトを作るときは、この値が 300 より短くても 300 秒待ちます |
| `EMBED_ENABLED` | `false` | AI 検索（[機能の詳細](features.md#ai-検索任意初期設定はオフ)）。有効にするとアイテムの文章、AI 検索の検索語、プロジェクト名（サイドバーのアイコンを選ぶため）が埋め込みサーバーに送られます |
| `EMBED_API_BASE_URL` | (空) | 埋め込みサーバーの URL（`/v1` まで。例: `https://embed.<tailnet>.ts.net/v1`）。https のみ（`127.0.0.1` / `localhost` は http も可） |
| `EMBED_API_KEY` | (空) | 埋め込みサーバーのトークン（[embed-server](../embed-server/README.md) の `EMBED_API_TOKEN` と同じ値） |
| `EMBED_MODEL` | `cl-nagoya/ruri-v3-310m` | モデル名。サーバーが別のモデルで答えたときは、そのモデルでベクトルを作り直します |
| `EMBED_QUERY_PREFIX` / `EMBED_DOCUMENT_PREFIX` | (モデルによる) | 検索語とアイテムの文章の前に付ける語。Ruri v3 は `検索クエリ: ` / `検索文書: `、e5 は `query: ` / `passage: `、それ以外は付けない |
| `EMBED_TOPIC_PREFIX` | (モデルによる) | プロジェクトのアイコンを選ぶとき、プロジェクト名とアイコンの言葉の前に付ける語。Ruri v3 は `トピック: `、e5 は `query: `、それ以外は付けない |
| `EMBED_MAX_INPUT_CHARS` | `1500` | 1件のアイテムから送る最大文字数 |
| `EMBED_BATCH_SIZE` | `16` | ベクトルを作るとき、1回に送るアイテムの数 |
| `EMBED_TIMEOUT_MS` | `30000` | ベクトルを作る呼び出しのタイムアウト（検索語は10秒） |
| `EMBED_POLL_INTERVAL_MS` | `30000` | ベクトルのないアイテムを確かめる間隔 |
| `RECOMMEND_ENABLED` | `false` | 毎日 X の投稿を検索して、保管庫に近いものを「今日のおすすめ」に出す（[機能の詳細](features.md#x-のおすすめ任意初期設定はオフ)）。検索語とアカウント名が Yahoo! JAPAN に送られます |
| `RECOMMEND_TIME` | `07:00` | 毎日の実行時刻（サーバーの時刻）。その時刻にサーバーが止まっていた日は、起動したときに実行 |
| `RECOMMEND_COUNT` | `5` | 1回に出す件数（うち1件は「意外枠」） |
| `RECOMMEND_MIN_LIKES` | `20` | 検索語で見つけた投稿に求めるいいね数（追っているアカウントの投稿には求めない） |
| `RECOMMEND_AUTHOR_MIN_ITEMS` | `3` | 保管庫にこの件数以上の投稿がある投稿者を自動で追う |

## バックアップとスナップショット

- REST API
  - `GET /api/export`（または `?format=v2`）: プロジェクト・リンク・抑止ルール込みの v2 完全JSONバックアップ
  - `GET /api/export?format=legacy`: レガシー互換（v1）JSONエクスポート
  - `POST /api/import`: v1 / v2 両対応の原子的リストア（最大15MB）
  - `POST /api/backup/snapshot`: `data/backups/vault-<timestamp>.db` へオンラインSQLiteスナップショット作成
- CLI からも同じことができます（[CLI](cli.md)）。
- 別のマシンへ引っ越すときは、`data/vault.db`（と必要なら `data/media/`）をコピーするだけで移行できます。
