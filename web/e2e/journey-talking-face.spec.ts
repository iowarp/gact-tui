import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type FrameLocator,
  type Page,
} from '@playwright/test';
import {
  agentCheckoutPath,
  agentUrl,
  apiJson,
  conversationLog,
  decisionCard,
  newConversation,
  registerRealStack,
  scriptModel,
  send,
} from './real-stack';

/*
 * The marketplace's talking-face plugin, as a person uses it: a key, a session, an answer read
 * aloud while the agent writes it, silence when the person speaks or writes, and the ends a
 * session has. Anam is never called. A service of this file gives the session tokens, and
 * `fixtures/talking-face/anam-sdk.js` is in the place of Anam's SDK; the page, the plugin's Python,
 * the key's way through CLIO and the agent are the shipped ones.
 */

registerRealStack();
test.setTimeout(300_000);

const SOURCE = agentCheckoutPath(
  ...['external', 'clio-agent-marketplace', 'plugins', 'talking-face'],
);
const SHOTS = process.env['TALKING_FACE_SHOTS'];
const KEY = 'anam-k3y-of-the-person';

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS && existsSync(SHOTS)) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Anam's token route, and what it was asked. `refuses` is its next answer in place of a token. */
class TokenService {
  readonly asked: { key: string; body: Record<string, unknown> }[] = [];
  stopped = 0;
  refuses: { status: number; body: object } | undefined;
  /** What the stand-in SDK does with the next token: see its `streamToVideoElement`. */
  then = '';
  private readonly server: Server = createServer((request, response) => {
    let text = '';
    request.on('data', (piece) => (text += piece));
    request.on('end', () => {
      if (request.url?.endsWith('/stopped')) {
        this.stopped += 1;
        response.end();
        return;
      }
      this.asked.push({ key: request.headers.authorization ?? '', body: JSON.parse(text) });
      const { status, body } = this.refuses ?? {
        status: 200,
        body: { sessionToken: `http://${this.host}${this.then}` },
      };
      this.refuses = undefined;
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    });
  });

  get host(): string {
    return `127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async open(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
  }
  close(): void {
    this.server.close();
  }
}

/** The plugin with `service` in the place of Anam, trusted and added to the conversation. */
async function carry(
  request: APIRequestContext,
  service: TokenService,
  sessionId: string,
): Promise<{ folder: string; marketplace: string }> {
  const folder = mkdtempSync(join(tmpdir(), 'clio-journey-talking-face-'));
  const code = join(SOURCE, 'ai.iowarp.clio', 'source');
  cpSync(code, folder, { recursive: true });
  const file = join(folder, 'plugin.py');
  writeFileSync(
    file,
    readFileSync(file, 'utf8')
      .replace('https://api.anam.ai', `http://${service.host}`)
      .replaceAll('"api.anam.ai"', `"${service.host}"`),
  );
  cpSync(
    join(import.meta.dirname, 'fixtures', 'talking-face', 'anam-sdk.js'),
    join(folder, 'views', 'anam-sdk.js'),
  );
  const { marketplace } = await apiJson<{ marketplace: string }>(
    request,
    'POST',
    '/v1/plugins/marketplaces',
    { source: folder },
  );
  await apiJson(request, 'POST', `/v1/plugins/marketplaces/${marketplace}/trust`, {});
  await apiJson(request, 'PATCH', `/v1/sessions/${sessionId}/agent`, {
    add: [`${marketplace}/talking-face`],
  });
  return { folder, marketplace };
}

interface Did {
  what: 'started' | 'said' | 'stream ended' | 'interrupted' | 'stopped';
  text: string;
  at: number;
}
const didIn = async (face: FrameLocator): Promise<Did[]> =>
  JSON.parse((await face.locator('body').getAttribute('data-sdk')) ?? '[]') as Did[];
const saidIn = async (face: FrameLocator, since = 0): Promise<string[]> =>
  (await didIn(face))
    .filter(({ what, at }) => what === 'said' && at >= since)
    .map(({ text }) => text);

const ANSWER = [
  '## The dune',
  '',
  'It is **4.5 m** high, as `run.h5` says. Its slope faces [east](https://example.org/map?a=b.c).',
  '',
  '```python',
  'print("Never. Read this.")',
  '```',
  '',
  '| Year | Height |',
  '|------|--------|',
  '| 2025 | 4. Low |',
  '',
  '1. Go there',
  '2. Measure it again',
].join('\n');
const LONG = Array.from(
  { length: 12 },
  (_, day) =>
    `On day ${day + 1} the wind moved the crest of the dune a little further to the east.`,
).join(' ');

test('a face reads the answers aloud, falls silent for the person, and stops by itself', async ({
  page,
  request,
}) => {
  const service = new TokenService();
  await service.open();
  const conversation = await newConversation(request, 'A voice for CLIO');
  const { folder, marketplace } = await carry(request, service, conversation.sessionId);
  const plugin = `/v1/plugins/${marketplace}/talking-face`;
  const setting = (name: string, value: number) =>
    apiJson(request, 'PUT', `${plugin}/settings/${name}`, { value });
  try {
    await scriptModel(request, [
      {
        when: { user: 'how high' },
        reply: { text: ANSWER, thinking: 'It is in the notes.', typing_s: 5 },
      },
      { when: { user: 'day by day' }, reply: { text: LONG, typing_s: 1 } },
      { when: { user: 'never mind' }, reply: { text: 'Fine, no more of it.', delay_s: 6 } },
      {
        when: { user: 'think aloud', step: 0 },
        reply: {
          thinking: 'What is it made of? The notes say it.',
          calls: [{ name: 'read_file', arguments: { path: 'notes.txt' } }],
          typing_s: 2,
        },
      },
      { when: { user: 'think aloud' }, reply: { text: 'It is sand.' } },
      { when: { user: 'before' }, reply: { text: 'An answer from before the tab was there.' } },
    ]);
    // The app's dictation, whose service hears "never mind" in whatever comes.
    await page.route('**/v1/voice', (route) => route.fulfill({ json: { has_key: true } }));
    await page.route('**/v1/voice/token', (route) => route.fulfill({ json: { token: 'test' } }));
    await page.routeWebSocket(/api\.elevenlabs\.io/u, (socket) => {
      let said = false;
      socket.send(JSON.stringify({ message_type: 'session_started' }));
      socket.onMessage((data) => {
        const { commit } = JSON.parse(String(data)) as { commit?: boolean };
        const text = said ? '' : 'never mind';
        if (commit) socket.send(JSON.stringify({ message_type: 'committed_transcript', text }));
        else if (!said) socket.send(JSON.stringify({ message_type: 'partial_transcript', text }));
        said ||= Boolean(commit);
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(conversation.url);
    await send(page, 'What came before?');
    await expect(conversationLog(page)).toContainText('An answer from before the tab was there.');
    await page.getByRole('button', { name: 'Show the workbench', exact: true }).click();
    await page
      .getByRole('toolbar', { name: 'Workbench lists', exact: true })
      .getByRole('button', { name: 'Face', exact: true })
      .click();
    const face = page.frameLocator('iframe[aria-label="Face"]').frameLocator('iframe');
    const status = face.locator('#status');
    const button = (name: string) => face.getByRole('button', { name, exact: true });
    await expect(status).toContainText(
      'after 1 minute of silence, and after 5 minutes at the latest',
    );
    await shot(page, 'off-1440');

    // Without a key it says where to give one, and nobody was asked anything.
    await button('Start').click();
    await expect(status).toContainText('CLIO has no Anam key yet');
    await expect(decisionCard(page, 'permission')).toHaveCount(0);
    await apiJson(request, 'PUT', `${plugin}/sign-ins/anam`, { secret: KEY });

    // CLIO asks once before the plugin's page may send to Anam. Its refusals are said in words.
    service.refuses = { status: 429, body: { error: 'Concurrent session limit reached' } };
    await button('Start').click();
    const card = decisionCard(page, 'permission');
    await expect(card).toContainText('POST');
    await shot(page, 'asks-1440');
    await card.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(status).toContainText('Another session is open with this Anam key');
    service.then = '/used-up';
    await button('Start').click();
    await expect(status).toHaveText('The minutes of your Anam plan are used up.');
    service.then = '';

    await button('Start').click();
    await expect(button('Stop')).toBeVisible();
    await expect(card).toHaveCount(0);
    await expect(face.locator('#time')).toHaveText(/^0:0\d of 5:00$/u);
    const { key, body } = service.asked.at(-1)!;
    expect(key).toBe(`Bearer ${KEY}`);
    expect(body).toMatchObject({
      personaConfig: { llmId: 'CUSTOMER_CLIENT_V1', maxSessionLengthSeconds: 300 },
      maxSessions: 1,
    });

    // Whole sentences while the agent still writes; no code, table, thinking or old answer.
    await send(page, 'How high is the dune?');
    await expect
      .poll(() => saidIn(face))
      .toEqual([
        'The dune.',
        'It is 4.5 m high, as run.h5 says.',
        'Its slope faces east.',
        '1: Go there.',
        '2: Measure it again.',
      ]);
    const first = await didIn(face);
    const [begun, ended] = ['said', 'stream ended'].map(
      (name) => first.find(({ what }) => what === name)!.at,
    );
    expect(ended! - begun!, 'it spoke while the answer was written').toBeGreaterThan(2_000);
    await expect(face.locator('#caption')).toHaveText('2: Measure it again.');
    await shot(page, 'on-1440');

    // The person writes: silence before the next answer has a word.
    const told = Date.now();
    await send(page, 'Tell me day by day.');
    await expect.poll(async () => (await saidIn(face, told)).length).toBeGreaterThan(1);
    const wrote = Date.now();
    await send(page, 'Oh, never mind.');
    await expect.poll(async () => (await didIn(face)).at(-1)?.what).toBe('interrupted');
    expect(Date.now() - wrote).toBeLessThan(5_000);
    await expect.poll(() => saidIn(face, wrote + 5_000)).toEqual(['Fine, no more of it.']);

    // The person talks: silence at once, and the same from the whole view.
    const again = Date.now();
    await send(page, 'Day by day again, please.');
    await button('Full view').click();
    await expect(button('Beside the conversation')).toBeVisible();
    await expect.poll(async () => (await saidIn(face, again)).length).toBeGreaterThan(1);
    await shot(page, 'full-1440');
    const talked = Date.now();
    await button('Talk').click();
    await expect.poll(async () => (await didIn(face)).at(-1)?.what).toBe('interrupted');
    await expect(button('Done')).toBeVisible();
    await expect.poll(() => saidIn(face, talked)).toEqual(['Fine, no more of it.']);
    await button('Beside the conversation').click();

    // Its thinking too, when that is asked for. Never a tool's call, or what it gave.
    writeFileSync(join(conversation.root, 'notes.txt'), 'Not to be heard. Sand.');
    await face.getByRole('switch', { name: 'Read its visible thinking too' }).check();
    const asked = Date.now();
    await send(page, 'Now think aloud.');
    await expect
      .poll(() => saidIn(face, asked))
      .toEqual(['What is it made of?', 'The notes say it.', 'It is sand.']);

    // Stop, silence, the longest session and a closed tab each end the session with Anam.
    const stops = service.stopped;
    await button('Stop').click();
    await expect(status).toHaveText('The face is off.');
    await expect.poll(() => service.stopped).toBe(stops + 1);
    await setting('idle_seconds', 5);
    await button('Start').click();
    await expect(status).toHaveText('The face stopped after 5 seconds of silence.');
    await setting('idle_seconds', 60);
    await setting('minutes', 0.1);
    await button('Start').click();
    await expect(status).toHaveText(
      'The face stopped after 6 seconds, the longest a session may be.',
    );
    await expect.poll(() => service.stopped).toBe(stops + 3);
    await setting('minutes', 5);
    await button('Start').click();
    await expect(button('Stop')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, 'on-390');
    await button('Full view').click();
    await shot(page, 'full-390');
    await page.goto('about:blank');
    await expect.poll(() => service.stopped).toBe(stops + 4);

    // An engine without live connections, as the Linux desktop app's.
    await page.addInitScript(() => Reflect.deleteProperty(window, 'RTCPeerConnection'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(conversation.url);
    await expect(status).toContainText('This app cannot open live video');
    await expect(button('Start')).toBeDisabled();
  } finally {
    service.close();
    await request.delete(`${agentUrl}/v1/plugins/marketplaces/${marketplace}`);
    rmSync(folder, { recursive: true, force: true });
  }
});
