/** Applying presets to items. Pure; regexes are compiled once per preset set. */
import type { ItemKind, ProjectItemRole, VaultItem } from '../types.js';
import type { ProjectPreset, TagRule, TextPattern, VaultPresets } from './types.js';

type MatchableItem = Pick<VaultItem, 'kind' | 'tags' | 'memo'>;

function compile(p: TextPattern | undefined): RegExp | null {
  return p ? new RegExp(p.pattern, p.flags ?? '') : null;
}

const lowerSet = (values: readonly string[] | undefined) => new Set((values ?? []).map((v) => v.toLowerCase()));

export interface CompiledPresets {
  projects: Array<{ preset: ProjectPreset; matches: (item: MatchableItem) => boolean }>;
  inferRole: (item: MatchableItem) => ProjectItemRole;
}

export function compilePresets(presets: VaultPresets): CompiledPresets {
  const projects = presets.projects.map((preset) => {
    const tags = lowerSet(preset.matchTags);
    const memo = compile(preset.matchMemo);
    return {
      preset,
      matches: (item: MatchableItem) =>
        item.tags.some((t) => tags.has(t.toLowerCase())) || (memo ? memo.test(item.memo ?? '') : false),
    };
  });

  const rules = presets.roleRules.map((rule) => ({
    role: rule.role,
    kinds: new Set<ItemKind>(rule.kinds ?? []),
    tags: lowerSet(rule.tags),
    memo: compile(rule.memo),
  }));

  const inferRole = (item: MatchableItem): ProjectItemRole => {
    const itemTags = item.tags.map((t) => t.toLowerCase());
    for (const rule of rules) {
      if (rule.kinds.has(item.kind)) return rule.role;
      if (itemTags.some((t) => rule.tags.has(t))) return rule.role;
      if (rule.memo?.test(item.memo ?? '')) return rule.role;
    }
    return presets.defaultRole;
  };

  return { projects, inferRole };
}

/** The tags of every rule whose pattern matches text, in rule order, without duplicates. */
export function compileTagRules(rules: readonly TagRule[]): (text: string) => string[] {
  const compiled = rules.map((rule) => ({ tag: rule.tag, re: new RegExp(rule.match.pattern, rule.match.flags ?? '') }));
  return (text) => [...new Set(compiled.filter((r) => r.re.test(text)).map((r) => r.tag))];
}
