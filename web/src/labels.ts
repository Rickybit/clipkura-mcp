/**
 * Every Japanese label the UI shows for an enum value, and the order those
 * values appear in selects and sections. Keyed by the shared types so a new
 * kind/role/relation/status fails to compile until it has a label.
 */
import type { ItemKind, ItemStatus, LinkRelation, ProjectItemRole } from '../../src/types';

export const KIND_LABELS: Record<ItemKind, string> = {
  tweet: 'ツイート',
  article: '記事',
  idea: 'アイデア',
};
export const KIND_ORDER: ItemKind[] = ['tweet', 'article', 'idea'];

/** Short role names: badges, selects. */
export const ROLE_LABELS: Record<ProjectItemRole, string> = {
  idea: 'アイデア',
  reference: '参考資料',
  architecture: 'アーキテクチャ',
  ui_design: 'UI・デザイン',
  model_tool: 'モデル・ツール',
  decision: '決定事項',
  todo: 'TODO',
};
/** Role selects list the usual choice (reference) first. */
export const ROLE_SELECT_ORDER: ProjectItemRole[] = [
  'reference',
  'idea',
  'architecture',
  'ui_design',
  'model_tool',
  'decision',
  'todo',
];

/** Section headings in a project, in brief order (decisions first). */
export const ROLE_SECTION_LABELS: Record<ProjectItemRole, string> = {
  decision: '決定事項',
  architecture: 'アーキテクチャ・構成',
  ui_design: 'UI・デザイン・モーション',
  model_tool: 'モデル・ライブラリ・ツール',
  idea: 'アイデア・企画メモ',
  todo: '試すこと・TODO',
  reference: '参考資料・知見',
};
export const ROLE_SECTION_ORDER: ProjectItemRole[] = [
  'decision',
  'architecture',
  'ui_design',
  'model_tool',
  'idea',
  'todo',
  'reference',
];

export const RELATION_LABELS: Record<LinkRelation, string> = {
  inspired_by: '着想元',
  related: '関連',
  explains: '解説',
  implements: '実装',
  supersedes: '更新',
};
export const RELATION_SELECT_ORDER: LinkRelation[] = [
  'related',
  'inspired_by',
  'explains',
  'implements',
  'supersedes',
];

/** Statuses are shown as their raw value. */
export const ITEM_STATUS_ORDER: ItemStatus[] = ['inbox', 'active', 'reference', 'done', 'archived'];

export type ListSort = 'newest' | 'source_date' | 'updated';
/** Sort choices while not searching (a query always sorts by relevance). */
export const SORT_OPTIONS: Array<{ value: ListSort; label: string }> = [
  { value: 'newest', label: '登録が新しい順' },
  { value: 'source_date', label: '投稿日が新しい順' },
  { value: 'updated', label: '更新が新しい順' },
];

export type TabView = 'home' | 'explore' | 'projects' | 'settings';
export const TAB_LABELS: Record<TabView, string> = {
  home: 'ホーム',
  explore: '保管庫',
  projects: 'プロジェクト',
  settings: 'MCP・設定',
};
/** In the dock and as the heading on a narrow screen, where four names share the width. */
export const MOBILE_TAB_LABELS: Record<TabView, string> = { ...TAB_LABELS, settings: '設定' };
