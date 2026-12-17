/**
 * The icons a project can have in the sidebar, each with the words it stands for. A project's icon is picked by
 * comparing its name with these words (src/embedding/projectIcons.ts), or chosen by the user from the same list. The
 * web app draws them with lucide (web/src/projectIcons.tsx); its map must have exactly these keys.
 *
 * The words are what the embedding model reads, so they say what a project is about, in Japanese first. Changing them
 * changes which icon new projects get; projects keep the icon they have until their name changes.
 */
export const PROJECT_ICON_WORDS = {
  watch: '腕時計 スマートウォッチ ストップウォッチ ウェアラブル端末 時計 watch',
  smartphone: 'スマホ 携帯 モバイルアプリ iPhone Android smartphone',
  bot: 'ロボット ボット スタックチャン 対話ロボット マスコット robot',
  'brain-circuit': '記憶 長期記憶 AIの頭脳 ニューラルネットワーク memory',
  brain: '脳 知識 思考 学習 心理 brain',
  cpu: 'CPU チップ 推論 ローカルLLM GPU 計算 inference',
  server: 'サーバー 自宅サーバー ホームラボ NAS server homelab',
  'hard-drive': 'ストレージ HDD バックアップ storage backup',
  database: 'データベース SQL データ保存 database',
  camera: 'カメラ 写真 撮影 camera',
  images: '写真 アルバム 画像ギャラリー フォトライブラリ photos',
  palette: 'デザイン UI 色 配色 アート design',
  'pen-tool': 'グラフィックデザイン ベクター イラスト illustration',
  'layout-dashboard': 'ダッシュボード 画面設計 レイアウト ウェブアプリ dashboard',
  workflow: 'ワークフロー 自動化 パイプライン ハーネス workflow automation',
  cable: '配線 接続 連携 インテグレーション integration',
  languages: '言語 日本語 翻訳 多言語 language translation',
  'audio-lines': '音声 音声合成 TTS 音声認識 声 voice speech',
  mic: 'マイク 録音 音声入力 ポッドキャスト podcast',
  music: '音楽 作曲 楽器 music',
  headphones: 'ヘッドホン オーディオ 音響 audio',
  'shield-check': 'セキュリティ 安全 検証 脆弱性 防御 security',
  lock: '暗号 認証 パスワード プライバシー privacy',
  bug: 'バグ デバッグ 不具合 debugging',
  code: 'プログラミング コード 開発 ソフトウェア programming',
  terminal: 'ターミナル コマンドライン CLI シェル terminal',
  'git-branch': 'Git バージョン管理 リポジトリ git',
  package: 'パッケージ ライブラリ OSS 配布 library',
  keyboard: 'キーボード 自作キーボード キースイッチ タイピング keyboard',
  mouse: 'マウス 入力デバイス mouse',
  monitor: 'モニター ディスプレイ PC デスクトップ desktop',
  'gamepad-2': 'ゲーム ゲーム開発 ゲーム機 game',
  printer: '3Dプリンター 印刷 造形 3D printing',
  box: '3Dモデル ケース 筐体 CAD',
  wrench: '工作 修理 DIY 道具 tools',
  'circuit-board': '電子工作 基板 マイコン Arduino ESP32 M5Stack electronics',
  radio: '無線 通信 IoT センサー sensor',
  network: 'ネットワーク インフラ VPN network',
  cloud: 'クラウド ホスティング SaaS cloud',
  globe: 'ウェブ サイト インターネット website',
  rss: 'ニュース RSS 情報収集 フィード news',
  'book-open': '読書 本 勉強 論文 reading',
  'graduation-cap': '勉強 資格 教育 講座 英語学習 study',
  'notebook-pen': 'メモ ノート 日記 notes',
  'pen-line': '文章 ライティング ブログ 執筆 writing',
  'message-circle': 'チャット 会話 コミュニケーション SNS chat',
  search: '検索 調査 リサーチ research',
  'chart-line': 'データ分析 統計 グラフ 投資 株 analytics',
  wallet: 'お金 家計 節約 支払い money',
  briefcase: '仕事 キャリア 転職 ビジネス work',
  rocket: '起業 スタートアップ ローンチ 個人開発 startup',
  lightbulb: 'アイデア 発想 企画 ideas',
  sparkles: '生成AI AIアート 画像生成 generative AI',
  video: '動画 映像 YouTube 配信 動画編集 video',
  film: '映画 アニメ 映像作品 movies',
  utensils: '料理 レシピ 食事 グルメ cooking',
  coffee: 'コーヒー カフェ 飲み物 coffee',
  dumbbell: '筋トレ 運動 フィットネス fitness',
  'heart-pulse': '健康 医療 睡眠 体調 health',
  plane: '旅行 出張 飛行機 travel',
  car: '車 ドライブ 自動車 car',
  house: '家 住まい 暮らし 引っ越し home',
  lamp: '照明 インテリア 家具 interior',
  leaf: '植物 園芸 自然 環境 gardening',
  'paw-print': 'ペット 犬 猫 動物 pets',
  baby: '子育て 育児 子ども parenting',
  'shopping-cart': '買い物 ガジェット 通販 shopping',
  calendar: '予定 スケジュール イベント schedule',
  users: 'チーム コミュニティ 人間関係 community',
  scale: '法律 契約 規約 law',
  'flask-conical': '実験 科学 化学 研究 science',
  map: '地図 位置情報 地域 maps',
} as const;

export type ProjectIconName = keyof typeof PROJECT_ICON_WORDS;

/** Every icon name, in the order the picker shows them. */
export const PROJECT_ICON_NAMES = Object.keys(PROJECT_ICON_WORDS) as ProjectIconName[];

export function isProjectIconName(value: unknown): value is ProjectIconName {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PROJECT_ICON_WORDS, value);
}

/** Who chose a project's icon: the embedding model from its name, or the user. */
export type ProjectIconSource = 'auto' | 'user';
