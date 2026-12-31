import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import {
  allowBasicCatalog,
  conversationLog,
  newConversation,
  produceA2ui,
  registerRealStack,
  removeBasicCatalog,
} from './real-stack';

/*
 * The bundle Desktop ships renders the whole official A2UI 0.9 example corpus that the
 * agent accepts through its producer route: no unknown component, no failed surface.
 */

registerRealStack();

test.afterAll(({ request }) => removeBasicCatalog(request));

const __dirname = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = resolve(__dirname, '../src/test-fixtures/a2ui/v0_9_1/examples');

interface Example {
  file: string;
  surfaceId: string;
  messages: { createSurface?: { surfaceId?: string } }[];
}

const examples: Example[] = readdirSync(EXAMPLES)
  .filter((name) => name.endsWith('.json') && name !== 'SOURCE.json')
  .sort()
  .map((file) => {
    const { messages } = JSON.parse(readFileSync(resolve(EXAMPLES, file), 'utf8')) as {
      messages: Example['messages'];
    };
    return { file, surfaceId: messages[0]?.createSurface?.surfaceId ?? '', messages };
  });

test('the Desktop bundle is the one under test', () => {
  // vite preview serves web/dist; Desktop packages tauri.conf.json's frontendDist.
  const confPath = resolve(__dirname, '../../desktop/src-tauri/tauri.conf.json');
  const conf = JSON.parse(readFileSync(confPath, 'utf8')) as { build: { frontendDist: string } };
  expect(resolve(dirname(confPath), conf.build.frontendDist)).toBe(resolve(__dirname, '../dist'));
});

test('every official A2UI example renders', async ({ page, request }) => {
  test.setTimeout(240_000);
  expect(examples).toHaveLength(43);
  expect(examples.every((example) => example.surfaceId)).toBe(true);
  const conversation = await newConversation(request, 'A2UI corpus');
  await allowBasicCatalog(request, conversation.sessionId);
  for (const example of examples)
    await produceA2ui(request, conversation.sessionId, example.messages);

  await page.goto(conversation.url);
  const log = conversationLog(page);
  await expect(log.getByRole('region', { name: /^Interactive surface,/u }).first()).toBeVisible({
    timeout: 30_000,
  });
  // Leave follow mode with the keyboard, then visit every host: surfaces outside the
  // viewport unmount, so each one is checked while it is on screen.
  await log.press('Home');
  const hosts = log.locator('[data-a2ui-viewport]');
  await expect(hosts).toHaveCount(examples.length, { timeout: 30_000 });
  const rendered = new Set<string>();
  for (let index = 0; index < examples.length; index += 1) {
    const host = hosts.nth(index);
    let seen: { id: string; text: string } | null = null;
    await expect(async () => {
      await host.scrollIntoViewIfNeeded({ timeout: 2_000 });
      // Identity and content in one frame: a neighbour's lazy height can unmount it.
      seen = await host.evaluate((element) => {
        const surface = element.querySelector('section[aria-label^="Interactive surface,"]');
        if (!surface) return null;
        const box = surface.getBoundingClientRect();
        if (box.height <= 0 || box.bottom <= 0 || box.top >= innerHeight) return null;
        return { id: surface.id, text: (surface as HTMLElement).innerText };
      });
      expect(seen?.id, `surface ${index} on screen`).toBeTruthy();
    }).toPass({ timeout: 15_000 });
    const { id, text } = seen!;
    rendered.add(id);
    expect(text, id).not.toMatch(/Unknown component|Interactive surface unavailable/u);
  }
  expect([...rendered].sort()).toEqual(
    examples.map((example) => `a2ui-surface-${encodeURIComponent(example.surfaceId)}`).sort(),
  );
});
