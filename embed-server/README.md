# 埋め込みサーバー（Jetson 用）

クリクラの AI 検索で使うベクトルを作るサーバーです。日本語向けの埋め込みモデル [Ruri v3](https://huggingface.co/cl-nagoya/ruri-v3-310m)（`cl-nagoya/ruri-v3-310m`、Apache-2.0）を、Jetson Orin の GPU で動かします。

## しくみ

コンテナを2つ動かします。

- `embed`: Ruri v3 と、Python の小さな HTTP サーバー（`server.py`）。OpenAI 互換の `POST /v1/embeddings` で、送られた文をベクトルにして返します。
- `tailscale`: このサーバー専用の Tailscale ノード `embed` です。`https://embed.<tailnet>.ts.net` への呼び出しを受けて、embed のコンテナへ渡します。

安全のための作りは次のとおりです。

- Jetson 本体にはポートを開けません。embed のコンテナには tailscale のコンテナからしかつながりません。
- Funnel は使わないので、インターネットには公開されません。Tailscale の中からだけつながります。
- `EMBED_API_TOKEN` の付いていない呼び出しは断ります（`/health` だけはトークンなしで答えます）。
- 送られた文は保存しません。ログに残すのは件数と時間だけです。
- コンテナの中は、モデルを置く `models/` と一時ファイルのほかには書き込めないようにしています。権限もすべて外して、一般ユーザー（UID 1000）で動かします。

モデルは初めて起動したときに Hugging Face から `models/` に取り込みます（約 1.2GB）。2回目からはそれを使います。

## 必要なもの

- Jetson Orin（JetPack 6.2 / L4T r36.4）。Orin Nano 8GB で動作を確かめています。
- Docker と NVIDIA Container Runtime（JetPack に入っています）。
- 作業するユーザーが docker グループに入っていること。入っていなければ、`sudo usermod -aG docker $USER` を実行して、ログインし直します。
- 空きメモリ 2GB ほど、ディスク 20GB ほど（ベースイメージ 6.7GB を展開します）。

## 立て方

このフォルダを Jetson に置いて（例: `~/clipkura-embed`）、そこで次を順に実行します。

1. トークンを作ります。クリクラ側にも同じ値を書くので、あとで使います。

   ```bash
   echo "EMBED_API_TOKEN=$(openssl rand -hex 32)" > .env && chmod 600 .env
   ```

2. イメージを作ります。ベースイメージ（Jetson 向けの PyTorch 入り、6.7GB）に、PyPI から transformers、sentence-transformers、sentencepiece、protobuf を足します。初回はベースイメージの取り込みに時間がかかります（Wi-Fi で 30 分ほどでした）。

   ```bash
   docker compose build
   ```

3. Tailscale にノード `embed` を加えます。表示されたリンクをブラウザで開いて承認します（初回だけ）。

   ```bash
   ./login.sh
   ```

4. 起動します。

   ```bash
   docker compose up -d
   ```

5. 動いているか確かめます。ログに `ready` が出て、tailnet の別の端末から `/health` に応答があれば完了です。起動からモデルの準備が済むまでは、15 秒ほどかかります。

   ```bash
   docker compose logs embed
   curl https://embed.<tailnet>.ts.net/health
   ```

## クリクラ側の設定

クリクラのサーバーの `.env` に次の3行を書いて、再起動します。`EMBED_API_KEY` には上で作った `.env` の `EMBED_API_TOKEN` と同じ値を書きます。

```bash
EMBED_ENABLED=true
EMBED_API_BASE_URL=https://embed.<tailnet>.ts.net/v1
EMBED_API_KEY=...
```

起動すると、今あるアイテムのベクトルを裏で順に作ります。進み具合は「MCP・設定」の「10. AI 検索」で確認できます。

## 速さとメモリ

Orin Nano 8GB で測った値です。

- 1500 字の文 16 件をまとめてベクトルにするのに約 1.2 秒、検索語 1 件なら約 0.1 秒です。
- コンテナが使うメモリは約 1.8GB で、そのうち約 1GB が GPU の分です。

Jetson では CPU と GPU が同じメモリを使います。ほかのプログラムやページキャッシュでメモリが埋まると、Linux が示す空きメモリは足りていても、GPU 用のメモリを新しく確保できないことがあります。そのため、サーバーは起動するときに一番大きい依頼の分の GPU メモリを確保し、手放さずに使い続けます。依頼の途中で足りなくなったときは、1 件ずつに分けてやり直します。

## うまく動かないとき

- 起動時のログに `NvMapMemAllocInternalTagged: ... error 12` が出ても、そのあとに `ready` が出ていれば問題ありません。GPU がメモリの確保に一度失敗し、PyTorch が確保をやり直したという記録です。
- `giving up: the GPU memory for a full batch never came free` で止まるときは、メモリが足りていません。GPU を使うほかのプログラムを止めるか、小さいモデルに替えます（「モデルを替える」を参照）。

## 止める・消す

- 止める: `docker compose stop`（起動は `docker compose start`）
- 消す: `docker compose down` のあと、Tailscale の管理画面でノード `embed` を削除し、`state/` と `models/` を消します。イメージも消すときは、`docker image rm clipkura-embed:local` を実行します。

Jetson を再起動したときは、コンテナも自動で立ち上がります。

## モデルを替える

`.env` に `EMBED_MODEL=cl-nagoya/ruri-v3-130m` のように書いて、`docker compose up -d` を実行します。メモリが足りないときは、小さいモデル（130m、70m、30m）にします。クリクラ側は、サーバーが答えたモデル名を見て、すべてのアイテムのベクトルを作り直します。クリクラ側の `EMBED_MODEL` も同じ名前にしておくと、起動時に表示されるモデル名が、実際に使うモデルと合います。
