import type { Project } from '../../src/types';
import { isGrownAiProject } from '../../src/core/aiProjects';

export interface ProjectLists {
  /** The user's own projects. */
  mine: Project[];
  /** AI projects with enough items to be shown (AI_PROJECT_MIN_ITEMS). */
  ai: Project[];
  /** AI projects still growing: only the projects tab shows them, folded. */
  growing: Project[];
}

/** The project list split the way the sidebar and the projects tab show it. Each keeps the server's order. */
export function splitProjects(projects: Project[]): ProjectLists {
  const lists: ProjectLists = { mine: [], ai: [], growing: [] };
  for (const p of projects) {
    if (p.origin !== 'ai') lists.mine.push(p);
    else if (isGrownAiProject(p)) lists.ai.push(p);
    else lists.growing.push(p);
  }
  return lists;
}
