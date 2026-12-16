import { describe, expect, it } from 'vitest';
import { RecordingTransport } from './recording-transport.test-helper.js';
import { ClioRepository } from './repository.js';

describe('ClioRepository interaction contracts', () => {
  it('uses the Code session to publish and unpublish a terminal preview', async () => {
    const transport = new RecordingTransport([
      { page: { id: 'p1', session_id: 'thread a', preview_port: 5173 } },
      undefined,
    ]);
    const repository = new ClioRepository(transport);
    const page = await repository.publishPreview('thread a', 5173);
    expect(page).toMatchObject({ id: 'p1', session_id: 'thread a', preview_port: 5173 });
    await repository.unpublishPreview('thread a', 5173);
    expect(transport.requests).toMatchObject([
      { method: 'POST', path: '/v1/code/sessions/thread%20a/previews', body: { port: 5173 } },
      { method: 'DELETE', path: '/v1/code/sessions/thread%20a/previews/5173' },
    ]);
  });
});
