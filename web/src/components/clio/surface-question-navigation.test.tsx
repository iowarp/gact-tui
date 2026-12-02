import type { A2UISurface, PendingInteraction } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { CLIO_A2UI_CATALOG_ID } from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import { embedsQuestionSurface, questionTabPath } from '@/lib/a2ui/question-navigation';
import { surfaceAwaitsPendingResponse } from './conversation-message-projection';

function dashboard(bound = false): A2UISurface {
  return {
    id: 'dashboard',
    session_id: 'owner',
    message_id: 'view-message',
    part_id: 'view-part',
    run_id: 'view-run',
    catalog_id: CLIO_A2UI_CATALOG_ID,
    protocol_version: '0.9.1',
    revision: 1,
    state: 'ready',
    message_revisions: [1, 2, 3],
    messages: [
      {
        version: 'v0.9.1',
        createSurface: { surfaceId: 'dashboard', catalogId: CLIO_A2UI_CATALOG_ID },
      },
      {
        version: 'v0.9.1',
        updateComponents: {
          surfaceId: 'dashboard',
          components: [
            {
              id: 'root',
              component: 'Tabs',
              ...(bound ? { activeTab: { path: '/activeTab' } } : {}),
              tabs: [
                { title: 'Overview', child: 'overview' },
                { title: 'Runs', child: 'runs' },
                { title: 'Metrics', child: 'metrics' },
                { title: 'Storage', child: 'storage' },
                { title: 'Decisions', child: 'decisions' },
              ],
            },
            {
              id: 'overview',
              component: 'TextField',
              label: 'Project name',
              value: { path: '/project' },
            },
            ...['runs', 'metrics', 'storage'].map((id) => ({
              id,
              component: 'Text',
              text: `${id} view`,
            })),
            { id: 'decisions', component: 'Column', children: ['warning', 'submit'] },
            { id: 'warning', component: 'Text', text: 'Delete 3 stale checkpoints?' },
            {
              id: 'submit',
              component: 'Button',
              child: 'submit-label',
              action: { event: { name: 'question.submit', context: { choice: 'delete' } } },
            },
            { id: 'submit-label', component: 'Text', text: 'Delete checkpoints' },
          ],
        },
      },
      {
        version: 'v0.9.1',
        updateDataModel: {
          surfaceId: 'dashboard',
          path: '/',
          value: { project: 'Demo', activeTab: 'overview' },
        },
      },
    ],
  };
}

function question(overrides: Partial<PendingInteraction> = {}): PendingInteraction {
  return {
    id: 'question:review',
    kind: 'question',
    owner_session_id: 'owner',
    attended_session_id: 'owner',
    status: 'pending',
    title: 'Question from agent',
    prompt: 'Review checkpoint cleanup',
    requires_human_response: true,
    source: { protocol: 'native', surface_id: 'dashboard' },
    payload: { response_mode: 'blocking', metadata: { a2ui_answer_action: 'question.submit' } },
    actions: ['answer', 'cancel'],
    created_at: '2026-10-15T00:00:00Z',
    ...overrides,
  };
}

describe('linked surface questions', () => {
  it('keeps linked and legacy questions in the original view; inline is an explicit choice', () => {
    const linked = question();
    expect(embedsQuestionSurface(linked)).toBe(false);
    expect(surfaceAwaitsPendingResponse([linked], 'dashboard')).toBe(false);
    const inline = question({ payload: { metadata: { a2ui_presentation: 'inline' } } });
    expect(embedsQuestionSurface(inline)).toBe(true);
    expect(surfaceAwaitsPendingResponse([inline], 'dashboard')).toBe(true);
    expect(
      surfaceAwaitsPendingResponse([{ ...inline, requires_human_response: false }], 'dashboard'),
    ).toBe(false);
  });

  it('finds the answer tab by action identity and refuses an ambiguous target', () => {
    const surface = dashboard();
    expect(questionTabPath(surface, 'question.submit').get('root')).toBe('decisions');
    expect(questionTabPath(surface, 'other.action').size).toBe(0);
    const update = surface.messages[1] as {
      updateComponents: { components: Record<string, unknown>[] };
    };
    update.updateComponents.components.push({
      id: 'runs',
      component: 'Button',
      child: 'submit-label',
      action: { event: { name: 'question.submit' } },
    });
    expect(questionTabPath(surface, 'question.submit').size).toBe(0);
  });

  it('finds nested tab ancestors and handles cyclic component references', () => {
    const surface = dashboard();
    const update = surface.messages[1] as {
      updateComponents: { components: Record<string, unknown>[] };
    };
    update.updateComponents.components.push(
      {
        id: 'decisions',
        component: 'Tabs',
        tabs: [
          { title: 'Other', child: 'cycle' },
          { title: 'Cleanup', child: 'submit' },
        ],
      },
      { id: 'cycle', component: 'Column', children: ['cycle'] },
    );
    expect([...questionTabPath(surface, 'question.submit')]).toEqual([
      ['root', 'decisions'],
      ['decisions', 'submit'],
    ]);
  });

  it('leaves malformed surface diagnostics to the renderer without crashing navigation', () => {
    expect(
      questionTabPath(
        {
          ...dashboard(),
          messages: [
            null,
            42,
            { updateComponents: { components: 42 } },
            {
              updateComponents: {
                components: [null, { id: 'tabs', component: 'Tabs', tabs: [null] }],
              },
            },
          ],
        },
        'question.submit',
      ).size,
    ).toBe(0);
  });
});
