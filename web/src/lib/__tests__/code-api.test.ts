import { expect, it, vi } from 'vitest';
import { engineForModel } from '@/components/clio/code/code-engine';
import { getCodeEngines, handoffAgentToCode, handoffCodeToAgent } from '@/lib/code-api';
import { listCodeSchedules } from '@/lib/code-schedules-api';
import { BrowserClioTransport } from '@/lib/transport/browser-transport';

it('uses the advertised provider route and default regardless of engine order or availability', async () => {
  const engine = {
    id: 'local',
    name: 'Local',
    auth_mode: 'native',
    supports_steer: false,
    supports_load: true,
    available: false,
    resolved_binary: null,
    unavailable_reason: 'Not installed',
  };
  const transport = new BrowserClioTransport({
    endpoint: 'http://clio.test',
    fetcher: async () =>
      Response.json({
        engines: [engine, { ...engine, id: 'remote', available: true, unavailable_reason: '' }],
        provider_engines: { custom: 'local' },
        default_engine_id: 'remote',
      }),
  });
  const catalog = await getCodeEngines(transport);
  expect(engineForModel(catalog, 'custom')).toMatchObject({ id: 'local', available: false });
  expect(engineForModel(catalog, 'other')?.id).toBe('remote');
});

it('applies the service timezone only to jobs without their own zone', async () => {
  const job = { session_id: 's', question: 'Build', code: {} };
  const transport = new BrowserClioTransport({
    endpoint: 'http://clio.test',
    fetcher: async () =>
      Response.json({
        cron_timezone: 'Europe/Athens',
        schedules: [
          { ...job, id: 'a' },
          { ...job, id: 'b', timezone: 'Asia/Tokyo' },
        ],
      }),
  });
  const { schedules } = await listCodeSchedules(transport);
  expect(schedules.map((row) => row.timezone)).toEqual(['Europe/Athens', 'Asia/Tokyo']);
  expect(schedules[0]?.code.approval_mode).toBeUndefined();
});

it('addresses both handoff directions on the code session routes', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ session_id: 'code 1', workspace_id: 'ws_1' }))
    .mockResolvedValueOnce(Response.json({ session_id: 'agent_2', workspace_id: 'ws_1' }));
  const transport = new BrowserClioTransport({ endpoint: 'http://clio.test', fetcher });
  const code = await handoffAgentToCode(transport, { source_session_id: 'agent_1' });
  const agent = await handoffCodeToAgent(transport, code.session_id);

  expect(agent).toEqual({ session_id: 'agent_2', workspace_id: 'ws_1' });
  expect(fetcher.mock.calls).toMatchObject([
    [
      'http://clio.test/v1/code/sessions/handoff',
      { method: 'POST', body: '{"source_session_id":"agent_1"}' },
    ],
    ['http://clio.test/v1/code/sessions/code%201/handoff', { method: 'POST', body: '{}' }],
  ]);
});
