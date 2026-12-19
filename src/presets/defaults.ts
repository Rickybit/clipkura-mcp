/**
 * Built-in presets, used when data/presets.json is absent or leaves a section
 * out: the starter projects that seeding/import can create (none), the rules
 * that guess an item's role when it is assigned to a project, and the topic
 * tags suggested for X posts.
 */
import type { ProjectPreset, RoleRule, TagRule, VaultPresets } from './types.js';

/**
 * No starter projects are built in: personal ones go in data/presets.json
 * (see data/presets.example.json), so the code carries no one's projects.
 */
export const DEFAULT_PROJECT_PRESETS: ProjectPreset[] = [];

/** First match wins; an item matching none gets defaultRole. */
export const DEFAULT_ROLE_RULES: RoleRule[] = [
  { role: 'idea', kinds: ['idea'] },
  {
    role: 'ui_design',
    tags: ['ui', 'ui参考', 'アバター', 'ホーム画面', 'デザイン', 'design.md', 'モーション'],
  },
  { role: 'architecture', tags: ['システム構成', 'エージェント構成', 'アーキテクチャ', 'リモート開発'] },
  {
    role: 'model_tool',
    tags: ['tts', 'gguf', 'モデル', 'mcp', '推論', 'トークナイザー', 'ファームウェア'],
  },
  { role: 'todo', memo: { pattern: '後でやる|あとでやる|触ってみる' } },
];

/**
 * General topics only; tags for one's own devices and projects (自作キーボード,
 * 家庭菜園, ...) go in data/presets.json. The fetcher itself adds
 * GitHub / Hugging Face when the post links there.
 */
export const DEFAULT_TWEET_TAG_RULES: TagRule[] = [
  { tag: 'MCP', match: { pattern: 'MCP', flags: 'i' } },
  { tag: 'ローカルLLM', match: { pattern: 'GGUF|llama\\.cpp|ローカルLLM', flags: 'i' } },
  // Whole words only, so "trust" or "Rusty" do not count.
  { tag: 'Rust', match: { pattern: '\\bRust\\b', flags: 'i' } },
];

export const DEFAULT_PRESETS: VaultPresets = {
  projects: DEFAULT_PROJECT_PRESETS,
  roleRules: DEFAULT_ROLE_RULES,
  defaultRole: 'reference',
  tweetTagRules: DEFAULT_TWEET_TAG_RULES,
};
