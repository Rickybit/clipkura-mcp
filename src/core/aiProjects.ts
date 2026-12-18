/**
 * Projects the AI makes from saved items (schema v12). Shared by the server and the web app.
 *
 * A project the user makes is theirs ('user'); one the AI makes while summarizing an item, or in the one-time build
 * from the whole vault, is the AI's ('ai'). The AI adds items only to its own projects, and never touches the user's.
 */
export type ProjectOrigin = 'user' | 'ai';

/**
 * Items an AI project needs before the list and the sidebar show it. Until then it is still growing: the projects tab
 * keeps it folded at the end, where it can be looked at or deleted. Real themes in a vault saved to daily reach four
 * within a few days, while chance pairs and threes stay behind.
 */
export const AI_PROJECT_MIN_ITEMS = 4;

/** Whether an AI project has grown enough to be shown in the list and the sidebar. */
export function isGrownAiProject(project: { itemCount?: number }): boolean {
  return (project.itemCount ?? 0) >= AI_PROJECT_MIN_ITEMS;
}
