import { describe, expect, it } from 'vitest';
import { terminalWorkingFolder } from './tool-terminal-folder';

describe('ToolTerminalResult', () => {
  it('reads the working folder from the producer detail only when it names one', () => {
    expect(
      terminalWorkingFolder({ id: 't', type: 'terminal', detail: 'Working directory: /w' }),
    ).toBe('/w');
    expect(
      terminalWorkingFolder({ id: 't', type: 'terminal', detail: 'Ran remotely' }),
    ).toBeUndefined();
  });
});
