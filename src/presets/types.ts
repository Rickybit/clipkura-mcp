/**
 * Presets are plain data (JSON-friendly: regexes are { pattern, flags }), so
 * they can live in code as defaults or be loaded from data/presets.json.
 */
import type { ItemKind, ProjectItemRole } from '../types.js';

/** A regular expression as data. Flags g and y are not allowed (stateful test()). */
export interface TextPattern {
  pattern: string;
  flags?: string;
}

/** A starter project and which items belong to it. */
export interface ProjectPreset {
  slug: string;
  name: string;
  description: string;
  goal: string;
  constraints: string;
  /** Items carrying any of these tags (case-insensitive) are assigned. */
  matchTags: string[];
  /** Items whose memo matches are assigned too. */
  matchMemo?: TextPattern;
}

/** Matches when the item has one of the kinds, OR one of the tags, OR a matching memo. */
export interface RoleRule {
  role: ProjectItemRole;
  kinds?: ItemKind[];
  tags?: string[];
  memo?: TextPattern;
}

/** Adds tag to an X post's save draft when the draft's title, body or links match. */
export interface TagRule {
  tag: string;
  match: TextPattern;
}

export interface VaultPresets {
  projects: ProjectPreset[];
  /** Tried in order; the first match decides the role. */
  roleRules: RoleRule[];
  defaultRole: ProjectItemRole;
  /** Every matching rule adds its tag, in rule order. */
  tweetTagRules: TagRule[];
}
