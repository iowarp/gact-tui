import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  fileTypeKey,
  matchesFilePattern,
  pluginViewerListSchema,
  pluginViewerSchema,
  pluginViewTabSchema,
  selectViewer,
  viewChangedSchema,
  viewToolProgressSchema,
  viewAccessAnswerSchema,
  viewAccessRequestedSchema,
  viewAccessSettledSchema,
  viewHostAnswerSchema,
  viewHostRequestedSchema,
  viewHostSettledSchema,
  viewOpeningRequestSchema,
  viewOpeningSchema,
  proposalReviewSchema,
  viewProposalRequestSchema,
  viewReloadSchema,
  viewSaveOutcomeSchema,
  viewSaveRequestSchema,
  type PluginViewer,
} from './plugin-view-contract.js';
import {
  decodeViewMessage,
  decodeViewResult,
  VIEW_METHODS,
  viewErrorReasonValues,
  viewMessageTransfers,
  ViewProtocolError,
  viewErrorCode,
  type ViewRequestMethod,
  type ViewSide,
} from './view-protocol.js';

/**
 * The golden files are clio-agent's `tests/fixtures/plugin_views/`, copied byte for byte.
 * clio-agent's `tests/test_gact/test_view_contract.py` decodes the same ones and compares
 * its copy with this one, so a field one side renames fails there or here.
 */
const folder = new URL('./fixtures/plugin-views/', import.meta.url);

/** Puts back what JSON cannot hold: buffers, and values too long to write out. */
function revive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(revive);
  if (!value || typeof value !== 'object') return value;
  const row = value as Record<string, unknown>;
  if (typeof row.$bytes === 'string')
    return new Uint8Array(Buffer.from(row.$bytes, 'base64')).buffer;
  if (Array.isArray(row.$repeat)) return String(row.$repeat[0]).repeat(row.$repeat[1] as number);
  if (Array.isArray(row.$list)) return Array(row.$list[1] as number).fill(row.$list[0]);
  return Object.fromEntries(Object.entries(row).map(([key, item]) => [key, revive(item)]));
}

function golden<T>(name: string): T {
  return revive(JSON.parse(readFileSync(new URL(`${name}.json`, folder), 'utf8'))) as T;
}

interface Refused {
  why: string;
  reason: string;
  message?: unknown;
  result?: unknown;
}
interface MethodFile {
  method: ViewRequestMethod;
  from: ViewSide;
  messages: { method: string; params: unknown }[];
  results?: unknown[];
  refused: Refused[];
}

function refusalOf(decode: () => unknown): string {
  try {
    decode();
  } catch (error) {
    if (error instanceof ViewProtocolError) return error.reason;
    throw error;
  }
  return 'accepted';
}

const methodFiles = readdirSync(folder)
  .map((file) => golden<Partial<MethodFile>>(file.replace(/\.json$/u, '')))
  .filter((file): file is MethodFile => typeof file.method === 'string');

describe('messages between a page and CLIO', () => {
  it('has a golden file for every method', () => {
    expect(methodFiles.map((file) => file.method).sort()).toEqual(Object.keys(VIEW_METHODS).sort());
  });

  it.each(methodFiles.map((file) => [file.method, file] as const))('decodes %s', (_, file) => {
    for (const message of file.messages)
      expect(decodeViewMessage(file.from, message)).toMatchObject({
        method: file.method,
        params: message.params,
      });
    for (const result of file.results ?? [])
      expect(decodeViewResult(file.method, result)).toMatchObject(result as object);
    expect(file.refused.length).toBeGreaterThan(0);
    for (const row of file.refused)
      expect([
        row.why,
        refusalOf(() =>
          'message' in row
            ? decodeViewMessage(file.from, row.message)
            : decodeViewResult(file.method, row.result),
        ),
      ]).toEqual([row.why, row.reason]);
  });

  it('decodes every error and refuses a broken envelope', () => {
    const file = golden<{
      errors: { reason: (typeof viewErrorReasonValues)[number]; message: unknown }[];
      refused: (Refused & { from: ViewSide })[];
    }>('envelope');
    expect(file.errors.map((row) => row.reason).sort()).toEqual([...viewErrorReasonValues].sort());
    for (const row of file.errors) {
      expect(decodeViewMessage('clio', row.message)).toMatchObject({
        kind: 'error',
        reason: row.reason,
      });
      expect(row.message).toMatchObject({ error: { code: viewErrorCode(row.reason) } });
    }
    for (const row of file.refused)
      expect([row.why, refusalOf(() => decodeViewMessage(row.from, row.message))]).toEqual([
        row.why,
        row.reason,
      ]);
  });

  it('reads a call as it is sent: a property that is undefined is not in it', () => {
    // A page's object reaches CLIO as it is, not as JSON, so it can still hold what JSON drops.
    const call = {
      jsonrpc: '2.0',
      id: 1,
      method: 'clio/data',
      params: { name: 'session', args: { face: undefined, voice: 'v_1' } },
    };
    const { params } = decodeViewMessage('page', call) as { params: { args: object } };
    expect(params.args).toEqual({ voice: 'v_1' });
    expect(Object.keys(params.args)).toEqual(['voice']);
    // What JSON cannot say at all is still refused.
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    const broken = { ...call, params: { name: 'session', args: loop } };
    expect(refusalOf(() => decodeViewMessage('page', broken))).not.toBe('accepted');
  });

  it('hands a proposal over without copying its files', () => {
    const [message] = golden<MethodFile>('clio-file-propose').messages;
    const buffers = viewMessageTransfers(message);
    expect(buffers).toHaveLength(2);
    const received = structuredClone(message, { transfer: buffers });
    expect(buffers.every((buffer) => buffer.byteLength === 0)).toBe(true);
    expect(decodeViewMessage('page', received)).toMatchObject({ method: 'clio/file/propose' });
  });
});

const rows: [string, z.ZodTypeAny][] = [
  ['row-tab', pluginViewTabSchema],
  ['row-viewer', pluginViewerSchema],
  ['viewer-list', pluginViewerListSchema],
  ['opening-request', viewOpeningRequestSchema],
  ['opening', viewOpeningSchema],
  ['host-requested', viewHostRequestedSchema],
  ['host-settled', viewHostSettledSchema],
  ['host-answer', viewHostAnswerSchema],
  ['access-requested', viewAccessRequestedSchema],
  ['access-settled', viewAccessSettledSchema],
  ['access-answer', viewAccessAnswerSchema],
  ['proposal-request', viewProposalRequestSchema],
  ['proposal-review', proposalReviewSchema],
  ['save-request', viewSaveRequestSchema],
  ['save-outcome', viewSaveOutcomeSchema],
  ['reload', viewReloadSchema],
  ['view-changed', viewChangedSchema],
  ['tool-progress', viewToolProgressSchema],
];

describe('what the server lists and answers', () => {
  it.each(rows)('decodes %s', (name, schema) => {
    const file = golden<{ rows: unknown[]; refused: { why: string; row: unknown }[] }>(name);
    for (const row of file.rows) expect(schema.parse(row)).toEqual(row);
    for (const { why, row } of file.refused)
      expect([why, schema.safeParse(row).success]).toEqual([why, false]);
  });
});

describe('which viewer opens a file', () => {
  const table = golden<{
    viewers: PluginViewer[];
    types: Record<string, string>;
    patterns: [string, string, boolean][];
    cases: {
      why: string;
      file: string;
      workspace_id: string;
      clio_viewer: boolean;
      choice?: string;
      declined?: string[];
      expect: { viewer: string; why: string; open_with: string[] };
    }[];
  }>('viewer-selection');

  it('names file types and matches patterns as the server does', () => {
    for (const [name, type] of Object.entries(table.types)) expect(fileTypeKey(name)).toBe(type);
    for (const [pattern, name, matches] of table.patterns)
      expect([pattern, name, matchesFilePattern(pattern, name)]).toEqual([pattern, name, matches]);
  });

  it.each(table.cases.map((row) => [row.why, row] as const))('%s', (_, row) => {
    const input = {
      fileName: row.file,
      workspaceId: row.workspace_id,
      clioViewer: row.clio_viewer,
      choice: row.choice,
      declined: row.declined,
    };
    const expected = {
      viewer: row.expect.viewer,
      why: row.expect.why,
      openWith: row.expect.open_with,
    };
    expect(selectViewer({ ...input, viewers: table.viewers })).toEqual(expected);
    // The order the server lists them in decides nothing.
    expect(selectViewer({ ...input, viewers: [...table.viewers].reverse() })).toEqual(expected);
  });
});
