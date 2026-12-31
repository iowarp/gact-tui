/** The notices about what behaviors of plugins did to a turn. */
const SOURCES = new Set([
  'hook_prompt_changed',
  'hook_prompt_answered',
  'hook_turn_finished',
  'hook_follow_up',
  'hook_model_again',
]);

export const isBehaviorNotice = ({ source }: { source: string }): boolean => SOURCES.has(source);
