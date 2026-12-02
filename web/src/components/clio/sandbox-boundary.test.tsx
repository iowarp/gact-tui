import { describe, expect, it } from 'vitest';
import { blockedProgram, sandboxBoundary } from './sandbox-boundary';

const denied = {
  kind: 'write_denied',
  confidence: 'confirmed',
  mechanism: 'landlock',
  paths: ['/home/ada/Desktop/out.csv'],
  request_roots: ['/home/ada/Desktop'],
  message: "CLIO's sandbox blocked this write. /home/ada/Desktop is not a permitted folder.",
};

describe('sandboxBoundary', () => {
  it('finds the diagnosis inside a task envelope and inside JSON text', () => {
    const envelope = {
      handle: 'task_1',
      result: { structuredContent: { exit_code: 1, boundary: denied } },
    };
    expect(sandboxBoundary(envelope)?.request_roots).toEqual(['/home/ada/Desktop']);
    const text = [{ type: 'text', text: JSON.stringify({ exit_code: 1, boundary: denied }) }];
    expect(sandboxBoundary(text)?.kind).toBe('write_denied');
    expect(sandboxBoundary({ exit_code: 1, stderr: 'boundary of the plot' })).toBeUndefined();
  });
});

it('names the script a blocked command ran', () => {
  expect(blockedProgram('python -u scripts/qc_sites.py --all')).toBe('qc_sites.py');
  expect(blockedProgram('make install')).toBe('make');
  expect(blockedProgram(undefined)).toBeUndefined();
});
