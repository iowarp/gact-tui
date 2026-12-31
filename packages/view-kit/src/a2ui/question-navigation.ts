import type { A2UISurface, PendingInteraction } from '@clio/core/v3';
import { createContext } from 'react';
import { surfaceComponents } from './surface-components.js';

export interface SurfaceQuestionTarget {
  sessionId: string;
  surfaceId?: string;
  invocationId?: string;
  answerAction: string;
  request: number;
}

/** Only an explicit producer choice embeds a surface inside a question. */
export function embedsQuestionSurface(interaction: PendingInteraction): boolean {
  return questionSurfaceMetadata(interaction)['a2ui_presentation'] === 'inline';
}

/** Read the server's open metadata without assuming its wire value is an object. */
export function questionSurfaceMetadata(interaction: PendingInteraction): Record<string, unknown> {
  const value = interaction.payload?.metadata;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function hasAnswerEvent(value: unknown, answerAction: string): boolean {
  if (Array.isArray(value)) return value.some((item) => hasAnswerEvent(item, answerAction));
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  const event = row['event'] as { name?: unknown } | undefined;
  return (
    event?.name === answerAction ||
    Object.values(row).some((child) => hasAnswerEvent(child, answerAction))
  );
}

/** True when the surface itself carries a control that emits the question's answer action. */
export function surfaceHasAnswerAction(
  surface: A2UISurface | undefined,
  interaction: PendingInteraction,
): boolean {
  if (!surface || surface.session_id !== interaction.owner_session_id || surface.state === 'deleted')
    return false;
  const answerAction = String(
    questionSurfaceMetadata(interaction)['a2ui_answer_action'] || 'question.submit',
  );
  for (const component of surfaceComponents(surface).values()) {
    if (hasAnswerEvent(component, answerAction)) return true;
  }
  return false;
}

/**
 * True when an interaction is answered only on its transcript surface (via
 * `SurfaceQuestionNotice`) rather than inside the shared Question card.
 *
 * A native `question` with choices, a bundle, or a structured/URL form always
 * renders in the shared Question card — a referenced `surface_id` is visual
 * context to review alongside the choices, never a reason to hide them.
 */
export function usesSurfaceQuestionNotice(
  interaction: PendingInteraction,
  surface?: A2UISurface,
): boolean {
  if (!interaction.source.surface_id || embedsQuestionSurface(interaction)) return false;
  if (interaction.kind === 'a2ui') return true;
  if (interaction.kind !== 'question') return false;
  const payload = interaction.payload;
  const bundle = Array.isArray(payload?.questions) && payload.questions.length > 0;
  const protocolForm =
    payload?.mode === 'url' || (payload?.mode === 'form' && Boolean(payload.fields?.length));
  const hasChoices = (payload?.options?.length ?? 0) > 0;
  if (bundle || protocolForm || hasChoices) return false;
  return surfaceHasAnswerAction(surface, interaction);
}

export const SurfaceQuestionTabs = createContext<
  { tabs: ReadonlyMap<string, string>; request: number } | undefined
>(undefined);

/** Find the tab ancestors of the named answer control, never from its label. */
export function questionTabPath(
  surface: A2UISurface,
  answerAction: string,
): ReadonlyMap<string, string> {
  const components = surfaceComponents(surface);
  const descendants = (value: unknown, key = ''): string[] => {
    if (typeof value === 'string')
      return ['child', 'children', 'explicitList', 'content', 'trigger'].includes(key) &&
        components.has(value)
        ? [value]
        : [];
    if (Array.isArray(value)) return value.flatMap((item) => descendants(item, key));
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).flatMap(([name, child]) => descendants(child, name));
  };
  const containsAnswer = (id: string, seen = new Set<string>()): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    const component = components.get(id);
    return Boolean(
      component &&
        (hasAnswerEvent(component, answerAction) ||
          descendants(component).some((child) => containsAnswer(child, seen))),
    );
  };
  const path = new Map<string, string>();
  for (const [id, component] of components) {
    if (component['component'] !== 'Tabs' || !Array.isArray(component['tabs'])) continue;
    const matches = component['tabs'].filter(
      (tab: { child?: unknown } | null) =>
        tab && typeof tab.child === 'string' && containsAnswer(tab.child),
    );
    // An ambiguous action must not silently open the wrong decision.
    if (matches.length === 1) path.set(id, matches[0].child as string);
  }
  return path;
}
