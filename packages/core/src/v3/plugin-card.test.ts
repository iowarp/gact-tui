import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { behaviorQuestionSchema } from './behavior-question-contract.js';
import { pluginCardDifferenceSchema, pluginCardSchema } from './plugin-card-contract.js';
import { pluginSignInLineSchema } from './plugin-sign-in-contract.js';
import { isPluginQuestion, pluginQuestionSchema } from './plugin-question-contract.js';

/**
 * The golden files are clio-agent's `tests/fixtures/plugin_card/` and `hook_question/`, copied
 * byte for byte. Its `tests/test_plugins/` makes them and compares the copies, so a field one
 * side renames fails there or here.
 */
const golden = (folder: string) => {
  const at = new URL(`./fixtures/${folder}/`, import.meta.url);
  return readdirSync(at).map((name): [string, Record<string, unknown>] => [
    name,
    JSON.parse(readFileSync(new URL(name, at), 'utf8')) as Record<string, unknown>,
  ]);
};
const cards = golden('plugin-card');
const named = (part: string) => cards.filter(([name]) => name.includes(part));
const [, signIns] = named('sign_ins')[0]!;

describe('the plugin card', () => {
  it.each(cards.filter(([name]) => !/^question|difference/u.test(name)))(
    'decodes %s with every line',
    (_name, { findings: _findings, ...sent }) => {
      expect(pluginCardSchema.parse(sent)).toEqual(sent);
    },
  );

  it.each(named('difference'))('decodes %s with every line', (_name, sent) => {
    expect(pluginCardDifferenceSchema.parse(sent)).toEqual(sent);
  });

  it('refuses a line that leaves out what it is about, and names a kind it does not know', () => {
    const lines = (line: unknown) => pluginCardSchema.safeParse({ ...signIns, lines: [line] });
    expect(lines({ kind: 'sign_in', name: 'ndp' }).success).toBe(false);
    expect(lines({ kind: 'sings', name: 'ndp' }).data?.lines).toEqual([
      { kind: 'other', name: 'sings' },
    ]);
    const [line] = (signIns.lines as { kind: string }[]).filter(({ kind }) => kind === 'sign_in');
    expect(pluginSignInLineSchema.parse(line).hosts).toEqual([
      'catalog.example.org',
      'files.example.org',
    ]);
  });
});

describe('the question about a plugin', () => {
  it.each(named('question_'))('decodes %s with everything the card shows', (_name, sent) => {
    expect(isPluginQuestion(sent)).toBe(true);
    const read = pluginQuestionSchema.parse(sent);
    const { card, difference, ...rest } = read;
    expect(sent).toMatchObject(rest);
    expect(card?.lines).toEqual((sent.card as { lines: unknown }).lines);
    expect(difference).toEqual(sent.difference);
  });
});

describe('the question of a behavior', () => {
  it.each(golden('hook-question'))('decodes %s', (_name, sent) => {
    const { ids: _ids, ...rest } = sent;
    expect(behaviorQuestionSchema.parse(sent)).toEqual({ ...rest, answered: false });
  });
});
