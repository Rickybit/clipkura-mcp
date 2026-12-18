/**
 * Picks the icon of a project's sidebar mark from its name. The name and the words of every icon
 * (src/core/projectIcons.ts) become vectors, and the closest icon wins; one that another project of the same list (the
 * user's, or the AI's) already has gives way to the next of the closest few, so that marks can be told apart. Only the name is sent: a description pulled
 * the icon of a device project towards the robot of another one.
 *
 * Runs in the embedding worker (src/embedding/worker.ts) for every project without an icon, and right after a project
 * is saved in the app. When the embedding server cannot be reached, the mark keeps the first letter until a later
 * round.
 */
import { PROJECT_ICON_NAMES, PROJECT_ICON_WORDS, type ProjectIconName } from '../core/projectIcons.js';
import type { VaultRepository } from '../db/vault.js';
import { EmbeddingApiError, type EmbedFn, type EmbedResult } from './client.js';

/** How far down the closest icons a project goes to find one no other project has. */
const AVOID_TAKEN_WITHIN = 3;
/** A longer name says no more about its icon. */
const MAX_NAME_CHARS = 200;

export interface ProjectIconConfig {
  /** Put before the name and before the words of each icon (Ruri v3: トピック: ). */
  topicPrefix: string;
  batchSize: number;
}

function dot(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

/**
 * The icon for a name's vector: the closest one, unless another project has it and one of the next closest is free.
 * iconVectors are in the order of PROJECT_ICON_NAMES.
 */
export function chooseIcon(
  nameVector: Float32Array,
  iconVectors: Float32Array[],
  taken: ReadonlySet<ProjectIconName>
): ProjectIconName {
  const ranked = PROJECT_ICON_NAMES.map((icon, i) => ({ icon, score: dot(nameVector, iconVectors[i]) })).sort(
    (a, b) => b.score - a.score
  );
  return (ranked.slice(0, AVOID_TAKEN_WITHIN).find((r) => !taken.has(r.icon)) ?? ranked[0]).icon;
}

export class ProjectIconPicker {
  /** The vectors of the icons' words, made once for each model the server answers with. */
  private icons: { model: string; vectors: Float32Array[] } | null = null;
  private running: Promise<number> | null = null;

  constructor(
    private readonly repo: VaultRepository,
    private readonly embed: EmbedFn,
    private readonly config: ProjectIconConfig
  ) {}

  /**
   * Gives every project without an icon one, and returns how many got one. Throws EmbeddingApiError when the server
   * fails. A call made while another runs gets the same result.
   */
  pickMissing(): Promise<number> {
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async run(): Promise<number> {
    const projects = this.repo.projects.listProjectIcons();
    const missing = projects.filter((p) => p.icon === null);
    if (missing.length === 0) return 0;

    const names = await this.embedAll(missing.map((p) => p.name.trim().slice(0, MAX_NAME_CHARS)));
    const icons = await this.iconVectors(names.model);

    // Marks only need telling apart within one list: the user's projects, or the AI's under their own heading.
    const taken = { user: new Set<ProjectIconName>(), ai: new Set<ProjectIconName>() };
    for (const p of projects) if (p.icon) taken[p.origin].add(p.icon);
    let picked = 0;
    missing.forEach((p, i) => {
      const icon = chooseIcon(names.vectors[i], icons, taken[p.origin]);
      if (this.repo.projects.savePickedIcon(p.id, p.name, p.storedIcon, icon)) {
        taken[p.origin].add(icon);
        picked += 1;
      }
    });
    return picked;
  }

  private async iconVectors(model: string): Promise<Float32Array[]> {
    if (this.icons?.model !== model) {
      const made = await this.embedAll(PROJECT_ICON_NAMES.map((name) => PROJECT_ICON_WORDS[name]));
      this.icons = { model: made.model, vectors: made.vectors };
    }
    // Vectors of two models cannot be compared; the server changed models between the calls, so try again later.
    if (this.icons.model !== model) throw new EmbeddingApiError(`the server changed models (${model}, then ${this.icons.model})`);
    return this.icons.vectors;
  }

  private async embedAll(texts: string[]): Promise<EmbedResult> {
    const vectors: Float32Array[] = [];
    let model = '';
    for (let start = 0; start < texts.length; start += this.config.batchSize) {
      const batch = texts.slice(start, start + this.config.batchSize).map((t) => `${this.config.topicPrefix}${t}`);
      const result = await this.embed(batch);
      if (model && result.model !== model) throw new EmbeddingApiError(`the server changed models (${model}, then ${result.model})`);
      model = result.model;
      vectors.push(...result.vectors);
    }
    return { model, vectors };
  }
}
