// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VoiceCaptureChunk, VoiceProblem } from '@/tauri/voice';
import { startBrowserAudioCapture, WORKLET_SOURCE } from './browser-capture';
import { startDesktopCaptureAudio } from './desktop-engine';
import {
  buildElevenLabsRealtimeUrl,
  ELEVENLABS_MAX_RECONNECT_ATTEMPTS,
  ElevenLabsVoiceEngine,
  type AudioSourceHandle,
} from './elevenlabs';
import { httpVoiceToken } from './http-client';
import {
  MULTILINGUAL_VOICE_LANGUAGES,
  resolveElevenLabsLanguageCode,
  resolveVoiceLanguage,
} from './languages';
import { VoiceDictationController, type DictationTarget } from './session';
import type { VoiceEngine, VoiceEngineStartOptions } from './types';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

interface MockWsConnection {
  url: string;
  received: unknown[];
  sendJson: (payload: unknown) => void;
  close: (code?: number) => void;
}

/**
 * Minimal RFC 6455 local WebSocket server over node:http for contract testing
 * without extra third-party dependencies.
 */
class LocalWsServer {
  private server = createServer();
  private sockets = new Set<Socket>();
  readonly connections: MockWsConnection[] = [];
  onConnection?: (conn: MockWsConnection) => void;

  async start(): Promise<string> {
    this.server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key || typeof key !== 'string') {
        socket.destroy();
        return;
      }
      const accept = createHash('sha1').update(key + WS_GUID).digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      );
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));

      const conn: MockWsConnection = {
        url: req.url ?? '/',
        received: [],
        sendJson: (payload) => {
          const body = Buffer.from(JSON.stringify(payload), 'utf8');
          const header =
            body.length < 126
              ? Buffer.from([0x81, body.length])
              : Buffer.from([0x81, 126, (body.length >> 8) & 0xff, body.length & 0xff]);
          socket.write(Buffer.concat([header, body]));
        },
        close: (code = 1000) => {
          const payload = Buffer.from([(code >> 8) & 0xff, code & 0xff]);
          socket.write(Buffer.concat([Buffer.from([0x88, 2]), payload]));
          socket.end();
        },
      };

      let buffer = Buffer.alloc(0);
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 2) {
          const opcode = buffer[0]! & 0x0f;
          const masked = (buffer[1]! & 0x80) !== 0;
          let length = buffer[1]! & 0x7f;
          let offset = 2;
          if (length === 126) {
            if (buffer.length < 4) return;
            length = buffer.readUInt16BE(2);
            offset = 4;
          } else if (length === 127) {
            if (buffer.length < 10) return;
            length = Number(buffer.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buffer.length < offset + maskLen + length) return;
          const mask = masked ? buffer.subarray(offset, offset + 4) : null;
          const data = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + length));
          buffer = buffer.subarray(offset + maskLen + length);
          if (mask) {
            for (let i = 0; i < data.length; i += 1) {
              data[i] = data[i]! ^ mask[i % 4]!;
            }
          }
          if (opcode === 0x8) {
            socket.end();
            return;
          }
          if (opcode === 0x1) {
            try {
              conn.received.push(JSON.parse(data.toString('utf8')));
            } catch {
              conn.received.push(data.toString('utf8'));
            }
          }
        }
      });

      this.connections.push(conn);
      this.onConnection?.(conn);
    });

    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const addr = this.server.address() as AddressInfo;
    return `ws://127.0.0.1:${addr.port}/v1/speech-to-text/realtime`;
  }

  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    this.sockets.clear();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe('ElevenLabsVoiceEngine contract (local WebSocket)', () => {
  let server: LocalWsServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  it('buffers audio captured before session_started, streams partials, and commits on finish', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk: ((chunk: VoiceCaptureChunk) => void) | null = null;
    const stopAudio = vi.fn(async () => {});

    let connRef: MockWsConnection | null = null;
    server.onConnection = (conn) => {
      connRef = conn;
    };

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_test_1' }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        const handle: AudioSourceHandle = { usingDefaultFallback: false, stop: stopAudio };
        return { ok: true, handle };
      },
    });

    const updates: Array<{ text: string; settled: boolean }> = [];
    const levels: number[] = [];
    const problems: VoiceProblem[] = [];

    engine.onText((text, settled) => updates.push({ text, settled }));
    engine.onLevel((level) => levels.push(level));
    engine.onProblem((problem) => problems.push(problem));

    const started = await engine.start({
      terms: ['ParaView'],
      strength: 'normal',
      language: 'en',
    });

    expect(started.usingDefaultFallback).toBe(false);
    // Emit audio BEFORE session_started arrives — must buffer and flush once ready!
    emitChunk!({ kind: 'audio', pcm16_base64: 'AAAA', level: 0.5 });
    expect(levels).toEqual([0.5]);

    await waitFor(() => connRef !== null);
    expect(connRef!.url).toContain('model_id=scribe_v3_live');
    expect(connRef!.url).toContain('audio_format=pcm_16000');
    expect(connRef!.url).toContain('commit_strategy=manual');
    expect(connRef!.url).toContain('token=tok_test_1');
    expect(connRef!.url).toContain('keyterms=');
    // Nothing sent yet before session_started
    expect(connRef!.received).toHaveLength(0);

    // Server sends session_started -> buffered audio flushes immediately
    connRef!.sendJson({ message_type: 'session_started' });
    await waitFor(() => connRef!.received.length >= 1);
    expect(connRef!.received[0]).toMatchObject({
      message_type: 'input_audio_chunk',
      audio_base_64: 'AAAA',
      commit: false,
      sample_rate: 16000,
    });

    // Server emits partial then committed
    connRef!.sendJson({ message_type: 'partial_transcript', text: 'hello para' });
    await waitFor(() => updates.some((u) => !u.settled && u.text === 'hello para'));

    // Finish sends final commit chunk and waits for committed_transcript
    const finishPromise = engine.finish();
    await waitFor(() =>
      connRef!.received.some(
        (msg) => (msg as { commit?: boolean }).commit === true,
      ),
    );
    connRef!.sendJson({ message_type: 'committed_transcript', text: 'hello ParaView' });
    const finalText = await finishPromise;

    expect(finalText).toBe('hello ParaView');
    expect(stopAudio).toHaveBeenCalledOnce();
    expect(problems).toEqual([]);
  });

  it('reconnects mid-stream with a fresh token and replays buffered audio without losing committed text', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk: ((chunk: VoiceCaptureChunk) => void) | null = null;
    let tokenCount = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_${tokenCount}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
      reconnectDelayMs: 25,
    });

    const updates: Array<{ text: string; settled: boolean }> = [];
    const problems: VoiceProblem[] = [];

    engine.onText((text, settled) => updates.push({ text, settled }));
    engine.onProblem((problem) => problems.push(problem));

    await engine.start({
      terms: [],
      strength: 'off',
    });

    await waitFor(() => server!.connections.length === 1);
    const firstConn = server.connections[0]!;
    expect(firstConn.url).not.toContain('keyterms=');
    firstConn.sendJson({ message_type: 'session_started' });
    firstConn.sendJson({ message_type: 'committed_transcript', text: 'First sentence.' });
    await waitFor(() => updates.some((u) => u.settled && u.text === 'First sentence.'));

    // Cut the WebSocket abruptly while user keeps speaking!
    firstConn.close(1011);
    emitChunk!({ kind: 'audio', pcm16_base64: 'BBBB', level: 0.4 });

    // Engine fetches a fresh token and opens connection #2
    await waitFor(() => server!.connections.length === 2, 4000);
    const secondConn = server.connections[1]!;
    expect(secondConn.url).toContain('token=tok_2');

    secondConn.sendJson({ message_type: 'session_started' });
    await waitFor(() =>
      secondConn.received.some(
        (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'BBBB',
      ),
    );

    const finishPromise = engine.finish();
    await waitFor(() =>
      secondConn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    secondConn.sendJson({ message_type: 'committed_transcript', text: 'Second sentence.' });
    const finalText = await finishPromise;

    expect(finalText).toBe('First sentence. Second sentence.');
    expect(problems).toEqual([]);
  });

  it('maps quota_exceeded and key_rejected token failures to the exact VoiceProblem codes and stops capture', async () => {
    const stopQuota = vi.fn(async () => {});
    const quotaProblems: VoiceProblem[] = [];
    const quotaEngine = new ElevenLabsVoiceEngine({
      fetchToken: async () => ({ ok: false, code: 'quota_exceeded' }),
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: stopQuota },
      }),
    });
    quotaEngine.onProblem((problem) => quotaProblems.push(problem));
    await expect(
      quotaEngine.start({
        terms: [],
        strength: 'normal',
      }),
    ).rejects.toMatchObject({ code: 'elevenlabs_quota_exceeded' });
    expect(quotaProblems[0]?.code).toBe('elevenlabs_quota_exceeded');
    expect(stopQuota).toHaveBeenCalledOnce();

    const stopBadKey = vi.fn(async () => {});
    const badKeyProblems: VoiceProblem[] = [];
    const badKeyEngine = new ElevenLabsVoiceEngine({
      fetchToken: async () => ({ ok: false, code: 'key_rejected' }),
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: stopBadKey },
      }),
    });
    badKeyEngine.onProblem((problem) => badKeyProblems.push(problem));
    await expect(
      badKeyEngine.start({
        terms: [],
        strength: 'normal',
      }),
    ).rejects.toMatchObject({ code: 'elevenlabs_key_rejected' });
    expect(badKeyProblems[0]?.code).toBe('elevenlabs_key_rejected');
    expect(stopBadKey).toHaveBeenCalledOnce();
  });

  it('stops a late-resolving audio handle when discard() happens during startup', async () => {
    const stopLateHandle = vi.fn(async () => {});
    let resolveAudio!: (
      value: { ok: true; handle: AudioSourceHandle } | { ok: false; problem: VoiceProblem },
    ) => void;
    let resolveToken!: (value: { ok: true; token: string }) => void;

    const engine = new ElevenLabsVoiceEngine({
      fetchToken: () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        }),
      startAudio: () =>
        new Promise((resolve) => {
          resolveAudio = resolve;
        }),
    });

    const startPromise = engine.start({ terms: [], strength: 'off' });
    const discardPromise = engine.discard();

    resolveAudio({
      ok: true,
      handle: { usingDefaultFallback: false, stop: stopLateHandle },
    });
    resolveToken({ ok: true, token: 'tok_late' });

    await Promise.all([startPromise, discardPromise]);
    expect(stopLateHandle).toHaveBeenCalledOnce();
  });

  it('drains buffered audio instead of finalizing empty when finish() is called before token and session_started', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let resolveToken!: (value: { ok: true; token: string }) => void;
    const stopAudio = vi.fn(async () => {});

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: stopAudio },
        };
      },
      finishTimeoutMs: 3000,
    });

    const startPromise = engine.start({ terms: [], strength: 'off' });
    await waitFor(() => typeof emitChunk === 'function');
    emitChunk({ kind: 'audio', pcm16_base64: 'PRE_TOKEN_FRAME', level: 0.4 });

    // Finish before token resolves or WebSocket opens
    const finishPromise = engine.finish();
    resolveToken({ ok: true, token: 'tok_early_finish' });

    await startPromise;
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });

    await waitFor(() =>
      conn.received.some(
        (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'PRE_TOKEN_FRAME',
      ),
    );
    await waitFor(() =>
      conn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    conn.sendJson({ message_type: 'committed_transcript', text: 'early finish words' });

    expect(await finishPromise).toBe('early finish words');
    expect(stopAudio).toHaveBeenCalledOnce();
  });

  it('preserves post-commit audio, replays only unacknowledged frames, and drains finish to the final commit ack', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let clock = 0;
    let tokenCount = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_wm_${tokenCount}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
      now: () => clock,
      commitMinIntervalMs: 100,
      silenceDurationMs: 50,
      reconnectDelayMs: 20,
      finishTimeoutMs: 3000,
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    conn1.sendJson({ message_type: 'session_started' });

    // Frame 1 + silence triggers pause commit #1
    clock = 100;
    emitChunk({ kind: 'audio', pcm16_base64: 'FRAME_1', level: 0.5 });
    clock = 250;
    emitChunk({ kind: 'audio', pcm16_base64: 'SILENCE_1', level: 0.01 });
    clock = 320;
    emitChunk({ kind: 'audio', pcm16_base64: 'SILENCE_2', level: 0.01 });

    await waitFor(() =>
      conn1.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );

    // Frame 2 arrives AFTER commit #1 was sent, BEFORE commit #1 is acknowledged
    clock = 350;
    emitChunk({ kind: 'audio', pcm16_base64: 'FRAME_2', level: 0.5 });
    await waitFor(() =>
      conn1.received.some((msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'FRAME_2'),
    );

    // Start finish while commit #1 is still in flight; engine sends final commit #2 for FRAME_2
    let finishSettled = false;
    const finishPromise = engine.finish().then((text) => {
      finishSettled = true;
      return text;
    });

    await waitFor(
      () =>
        conn1.received.filter((msg) => (msg as { commit?: boolean }).commit === true).length === 2,
    );

    // Ack commit #1 — must NOT resolve finish yet, and must drop ONLY FRAME_1/SILENCE_*, keeping FRAME_2
    conn1.sendJson({ message_type: 'committed_transcript', text: 'First half.' });
    await new Promise((r) => setTimeout(r, 40));
    expect(finishSettled).toBe(false);

    // Drop socket before commit #2 is acknowledged — reconnect must replay ONLY FRAME_2 (not FRAME_1)
    conn1.close(1011);
    await waitFor(() => server!.connections.length === 2, 4000);
    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });

    await waitFor(() =>
      conn2.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    const replayedAudio = conn2.received
      .map((msg) => (msg as { audio_base_64?: string }).audio_base_64)
      .filter((chunk): chunk is string => Boolean(chunk));
    expect(replayedAudio).toEqual(['FRAME_2']);

    // Ack commit #2 on conn2 -> finish resolves with both halves
    conn2.sendJson({ message_type: 'committed_transcript', text: 'Second half.' });
    expect(await finishPromise).toBe('First half. Second half.');
  });

  it('bounds reconnect attempts when sockets fail before session_started and surfaces unreachable while retaining text', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let tokenCount = 0;
    const updates: Array<{ text: string; settled: boolean }> = [];
    const problems: VoiceProblem[] = [];

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_retry_${tokenCount}` };
      },
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: async () => {} },
      }),
      reconnectDelayMs: 10,
    });

    engine.onText((text, settled) => updates.push({ text, settled }));
    engine.onProblem((problem) => problems.push(problem));

    // Close every reconnect socket immediately before session_started
    server.onConnection = (conn) => {
      if (server!.connections.length > 1) {
        setTimeout(() => conn.close(1011), 5);
      }
    };

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const first = server.connections[0]!;
    first.sendJson({ message_type: 'session_started' });
    first.sendJson({ message_type: 'committed_transcript', text: 'Kept before drop.' });
    await waitFor(() => updates.some((u) => u.settled && u.text === 'Kept before drop.'));

    first.close(1011);

    await waitFor(() => problems.length === 1, 4000);
    expect(problems[0]?.code).toBe('elevenlabs_unreachable');
    // 1 initial connection + 3 bounded reconnect attempts
    expect(server.connections.length).toBe(4);
    expect(updates[updates.length - 1]).toEqual({ text: 'Kept before drop.', settled: true });
  });

  it('rejects finish() with elevenlabs_unreachable on timeout instead of silent success', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_timeout' }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
      finishTimeoutMs: 60,
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });
    emitChunk({ kind: 'audio', pcm16_base64: 'UNACKED', level: 0.5 });

    // Server never sends committed_transcript
    await expect(engine.finish()).rejects.toMatchObject({ code: 'elevenlabs_unreachable' });
  });

  it('keeps tail frames flushed by stopAudio() during finish() and sends them before the final commit', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_tail' }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: {
            usingDefaultFallback: false,
            stop: async () => {
              // Flush a final ring-buffer frame right before capture stops.
              onChunk({ kind: 'audio', pcm16_base64: 'TAIL_FRAME', level: 0.4 });
            },
          },
        };
      },
      finishTimeoutMs: 3000,
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });

    emitChunk({ kind: 'audio', pcm16_base64: 'HEAD_FRAME', level: 0.5 });

    const finishPromise = engine.finish();
    await waitFor(() =>
      conn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );

    const orderedAudio = conn.received
      .map((msg) => (msg as { audio_base_64?: string }).audio_base_64)
      .filter((chunk): chunk is string => Boolean(chunk));
    expect(orderedAudio).toEqual(['HEAD_FRAME', 'TAIL_FRAME']);

    const tailIndex = conn.received.findIndex(
      (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'TAIL_FRAME',
    );
    const commitIndex = conn.received.findIndex(
      (msg) => (msg as { commit?: boolean }).commit === true,
    );
    expect(tailIndex).toBeGreaterThanOrEqual(0);
    expect(commitIndex).toBeGreaterThan(tailIndex);

    conn.sendJson({ message_type: 'committed_transcript', text: 'head and tail' });
    expect(await finishPromise).toBe('head and tail');
  });

  it('defers no-data finish decision while worklet is draining when token arrives mid-drain before first full frame', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let resolveToken!: (value: { ok: true; token: string }) => void;
    let finishDrain!: () => void;
    const stopOptions: Array<{ flush?: boolean } | undefined> = [];

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: {
            usingDefaultFallback: false,
            stop: (options) => {
              stopOptions.push(options);
              return new Promise<void>((resolve) => {
                finishDrain = () => {
                  // Only emit the trailing partial chunk AFTER token has arrived.
                  emitChunk({ kind: 'audio', pcm16_base64: 'PARTIAL_TAIL_ONLY', level: 0.45 });
                  resolve();
                };
              });
            },
          },
        };
      },
      finishTimeoutMs: 3000,
    });

    const startPromise = engine.start({ terms: [], strength: 'off' });
    // Audio handle resolves immediately, before any full frame is emitted and before token resolves.
    await Promise.resolve();
    await Promise.resolve();

    // User presses Finish before the first full frame arrives; worklet begins draining.
    const finishPromise = engine.finish();
    await waitFor(() => stopOptions.length === 1);
    expect(stopOptions[0]).toEqual({ flush: true });

    // Token arrives WHILE stop({ flush: true }) is still draining and uncommittedAudio is still empty.
    resolveToken({ ok: true, token: 'tok_mid_drain' });
    await startPromise;
    // Socket must not open prematurely before drain completes.
    expect(server.connections.length).toBe(0);

    // Worklet flushes its trailing partial frame and finishes draining.
    finishDrain();

    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });
    await waitFor(() =>
      conn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );

    const sentAudio = conn.received
      .map((msg) => (msg as { audio_base_64?: string }).audio_base_64)
      .filter((chunk): chunk is string => Boolean(chunk));
    expect(sentAudio).toEqual(['PARTIAL_TAIL_ONLY']);

    conn.sendJson({ message_type: 'committed_transcript', text: 'short word' });
    expect(await finishPromise).toBe('short word');
  });

  it('hands an audio handle resolving during normal Finish over to flush/drain while still aborting on timeout or discard', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let resolveAudio!: (value: { ok: true; handle: AudioSourceHandle }) => void;
    const stopOptions: Array<{ flush?: boolean } | undefined> = [];

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_handle_during_finish' }),
      startAudio: (onChunk) => {
        emitChunk = onChunk;
        return new Promise((resolve) => {
          resolveAudio = resolve;
        });
      },
      finishTimeoutMs: 3000,
    });

    const startPromise = engine.start({ terms: [], strength: 'off' });

    // Finish is pressed while startAudio() is still resolving (not timed out, not discarded).
    const finishPromise = engine.finish();

    // Handle resolves during normal Finish -> must be handed to finish() for flush:true, not stop({flush:false}).
    resolveAudio({
      ok: true,
      handle: {
        usingDefaultFallback: false,
        stop: async (options) => {
          stopOptions.push(options);
          if (options?.flush) {
            emitChunk({ kind: 'audio', pcm16_base64: 'DRAINED_ON_FINISH', level: 0.35 });
          }
        },
      },
    });

    await startPromise;
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });
    await waitFor(() =>
      conn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );

    expect(stopOptions).toEqual([{ flush: true }]);
    const sentAudio = conn.received
      .map((msg) => (msg as { audio_base_64?: string }).audio_base_64)
      .filter((chunk): chunk is string => Boolean(chunk));
    expect(sentAudio).toEqual(['DRAINED_ON_FINISH']);

    conn.sendJson({ message_type: 'committed_transcript', text: 'caught tail' });
    expect(await finishPromise).toBe('caught tail');

    // Timeout case: if startAudio() hangs past finishTimeoutMs, finish rejects and any late handle gets flush:false.
    let resolveLateAudio!: (value: { ok: true; handle: AudioSourceHandle }) => void;
    const lateStopOptions: Array<{ flush?: boolean } | undefined> = [];
    const timeoutEngine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_timeout_handle' }),
      startAudio: () =>
        new Promise((resolve) => {
          resolveLateAudio = resolve;
        }),
      finishTimeoutMs: 40,
    });

    const timeoutStart = timeoutEngine.start({ terms: [], strength: 'off' });
    await expect(timeoutEngine.finish()).rejects.toMatchObject({ code: 'capture_failed' });
    resolveLateAudio({
      ok: true,
      handle: {
        usingDefaultFallback: false,
        stop: async (options) => {
          lateStopOptions.push(options);
        },
      },
    });
    await timeoutStart;
    expect(lateStopOptions).toEqual([{ flush: false }]);
  });

  it('does not block discard() on a pending audio permission prompt and stops any late handle', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let resolveAudio!: (value: { ok: true; handle: AudioSourceHandle }) => void;
    const lateStop = vi.fn(async () => {});

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok_perm' }),
      startAudio: () =>
        new Promise((resolve) => {
          resolveAudio = resolve;
        }),
    });

    const startPromise = engine.start({ terms: [], strength: 'off' });

    // Discard immediately while startAudio() is still pending (e.g. browser permission prompt).
    await engine.discard();

    // Now the permission prompt resolves late: engine must stop the handle and never leak capture.
    resolveAudio({ ok: true, handle: { usingDefaultFallback: false, stop: lateStop } });
    await startPromise;
    await waitFor(() => lateStop.mock.calls.length === 1);
    expect(lateStop).toHaveBeenCalledOnce();
  });

  it('reconnects and replays unacknowledged frames on transient provider error without losing speech', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let tokenCount = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_err_${tokenCount}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
      reconnectDelayMs: 15,
      finishTimeoutMs: 3000,
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    conn1.sendJson({ message_type: 'session_started' });

    emitChunk({ kind: 'audio', pcm16_base64: 'REPLAY_ME', level: 0.5 });
    await waitFor(() =>
      conn1.received.some((msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'REPLAY_ME'),
    );

    // Transient provider error triggers bounded reconnect + replay.
    conn1.sendJson({ message_type: 'transcriber_error', code: 'temporary_overload' });

    await waitFor(() => server!.connections.length === 2, 4000);
    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });

    await waitFor(() =>
      conn2.received.some((msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'REPLAY_ME'),
    );

    const finishPromise = engine.finish();
    await waitFor(() =>
      conn2.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    conn2.sendJson({ message_type: 'committed_transcript', text: 'recovered words' });
    expect(await finishPromise).toBe('recovered words');
  });

  it('recovers when an open socket never sends session_started, replays buffered audio, and ignores stale callbacks', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let tokenCount = 0;
    const problems: VoiceProblem[] = [];

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_hs_${tokenCount}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
      handshakeTimeoutMs: 60,
      reconnectDelayMs: 10,
      finishTimeoutMs: 3000,
    });
    engine.onProblem((p) => problems.push(p));

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    emitChunk({ kind: 'audio', pcm16_base64: 'BUFFERED_BEFORE_HS', level: 0.4 });

    // Socket 1 stays open without sending session_started -> handshake timer triggers reconnect.
    await waitFor(() => server!.connections.length === 2, 3000);
    // Late stale message on socket 1 must be ignored.
    conn1.sendJson({ message_type: 'committed_transcript', text: 'STALE_SOCKET_TEXT' });

    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });
    await waitFor(() =>
      conn2.received.some(
        (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'BUFFERED_BEFORE_HS',
      ),
    );

    const finishPromise = engine.finish();
    await waitFor(() =>
      conn2.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    conn2.sendJson({ message_type: 'committed_transcript', text: 'fresh handshake' });
    expect(await finishPromise).toBe('fresh handshake');
    expect(problems).toEqual([]);
  });

  it('bounds handshake stalls and stops capture with elevenlabs_unreachable when exhausted', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    const stopOptions: Array<{ flush?: boolean } | undefined> = [];
    const problems: VoiceProblem[] = [];
    let tokenCount = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_hs_fail_${tokenCount}` };
      },
      startAudio: async () => ({
        ok: true,
        handle: {
          usingDefaultFallback: false,
          stop: async (opts) => {
            stopOptions.push(opts);
          },
        },
      }),
      handshakeTimeoutMs: 40,
      reconnectDelayMs: 5,
    });
    engine.onProblem((p) => problems.push(p));

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => problems.length === 1, 3000);
    expect(problems[0]).toEqual({ code: 'elevenlabs_unreachable' });
    expect(tokenCount).toBe(1 + ELEVENLABS_MAX_RECONNECT_ATTEMPTS);
    expect(stopOptions).toEqual([{ flush: false }]);
  });

  it('recovers from an unacknowledged pause commit without socket close and exhausts cleanly while preserving text', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let fakeNow = 1000;
    let tokenCount = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      now: () => fakeNow,
      commitMinIntervalMs: 1000,
      silenceDurationMs: 200,
      commitAckTimeoutMs: 60,
      reconnectDelayMs: 10,
      finishTimeoutMs: 3000,
      fetchToken: async () => {
        tokenCount += 1;
        return { ok: true, token: `tok_ack_${tokenCount}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    conn1.sendJson({ message_type: 'session_started' });

    emitChunk({ kind: 'audio', pcm16_base64: 'PAUSE_SPEECH', level: 0.5 });
    await waitFor(() =>
      conn1.received.some(
        (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'PAUSE_SPEECH',
      ),
    );
    fakeNow = 2100;
    emitChunk({ kind: 'audio', pcm16_base64: 'SIL1', level: 0.01 });
    fakeNow = 2400;
    emitChunk({ kind: 'audio', pcm16_base64: 'SIL2', level: 0.01 });

    await waitFor(() =>
      conn1.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    // conn1 never replies with committed_transcript -> commitAckTimer triggers reconnect + commit replay.
    await waitFor(() => server!.connections.length === 2, 3000);
    conn1.sendJson({ message_type: 'committed_transcript', text: 'STALE_ACK' });

    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });
    await waitFor(() =>
      conn2.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    const replayedAudio = conn2.received
      .map((msg) => (msg as { audio_base_64?: string }).audio_base_64)
      .filter((c): c is string => Boolean(c));
    expect(replayedAudio).toEqual(['PAUSE_SPEECH', 'SIL1', 'SIL2']);

    conn2.sendJson({ message_type: 'committed_transcript', text: 'pause recovered' });
    const finishPromise = engine.finish();
    expect(await finishPromise).toBe('pause recovered');

    // Exhaustion case: preserves prior committed text and stops capture.
    const stopOptions: Array<{ flush?: boolean } | undefined> = [];
    const problems: VoiceProblem[] = [];
    const texts: Array<{ text: string; settled: boolean }> = [];
    let emit2!: (chunk: VoiceCaptureChunk) => void;
    let fakeNow2 = 1000;
    let tokenCount2 = 0;

    const exhaustEngine = new ElevenLabsVoiceEngine({
      wsUrl,
      now: () => fakeNow2,
      commitMinIntervalMs: 1000,
      silenceDurationMs: 200,
      commitAckTimeoutMs: 40,
      reconnectDelayMs: 5,
      fetchToken: async () => {
        tokenCount2 += 1;
        return { ok: true, token: `tok_ack_exh_${tokenCount2}` };
      },
      startAudio: async (onChunk) => {
        emit2 = onChunk;
        return {
          ok: true,
          handle: {
            usingDefaultFallback: false,
            stop: async (opts) => {
              stopOptions.push(opts);
            },
          },
        };
      },
    });
    exhaustEngine.onText((text, settled) => texts.push({ text, settled }));
    exhaustEngine.onProblem((p) => problems.push(p));

    const baseConns = server.connections.length;
    await exhaustEngine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === baseConns + 1);
    const c1 = server.connections[baseConns]!;
    c1.sendJson({ message_type: 'session_started' });
    c1.sendJson({ message_type: 'committed_transcript', text: 'kept earlier' });

    // Every subsequent socket sends session_started so the pause commit is replayed and unacked.
    let handled = baseConns + 1;
    const poller = setInterval(() => {
      while (server && server.connections.length > handled) {
        server.connections[handled]!.sendJson({ message_type: 'session_started' });
        handled += 1;
      }
    }, 5);

    try {
      emit2({ kind: 'audio', pcm16_base64: 'UNACKED_SPEECH', level: 0.5 });
      await waitFor(() =>
        c1.received.some(
          (msg) => (msg as { audio_base_64?: string }).audio_base_64 === 'UNACKED_SPEECH',
        ),
      );
      fakeNow2 = 2500;
      emit2({ kind: 'audio', pcm16_base64: 'S1', level: 0.01 });
      fakeNow2 = 2800;
      emit2({ kind: 'audio', pcm16_base64: 'S2', level: 0.01 });

      await waitFor(() => problems.length === 1, 3000);
      expect(problems[0]).toEqual({ code: 'elevenlabs_unreachable' });
      expect(stopOptions).toEqual([{ flush: false }]);
      expect(texts.some((t) => t.settled && t.text === 'kept earlier')).toBe(true);
    } finally {
      clearInterval(poller);
    }
  });

  it('does not time out healthy silence or long continuous dictation without an outstanding protocol reply', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    const problems: VoiceProblem[] = [];

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      handshakeTimeoutMs: 40,
      commitAckTimeoutMs: 40,
      commitMinIntervalMs: 60_000,
      finishTimeoutMs: 3000,
      fetchToken: async () => ({ ok: true, token: 'tok_healthy' }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
    });
    engine.onProblem((p) => problems.push(p));

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });

    // Wait well past both handshakeTimeoutMs and commitAckTimeoutMs with silence & speech.
    emitChunk({ kind: 'audio', pcm16_base64: 'QUIET', level: 0.005 });
    await new Promise((r) => setTimeout(r, 90));
    emitChunk({ kind: 'audio', pcm16_base64: 'TALKING', level: 0.5 });
    await new Promise((r) => setTimeout(r, 90));

    expect(server.connections.length).toBe(1);
    expect(problems).toEqual([]);

    const finishPromise = engine.finish();
    await waitFor(() =>
      conn.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    conn.sendJson({ message_type: 'committed_transcript', text: 'long dictation ok' });
    expect(await finishPromise).toBe('long dictation ok');
  });

  it('bounds stalled browser httpVoiceToken fetches and retries or exhausts cleanly on token stalls, with silent discard', async () => {
    // 1. Real local HTTP server that accepts POST /v1/voice/token and never replies.
    const hangingServer = createServer((_req, _res) => {
      // Intentionally hang without ending the response.
    });
    await new Promise<void>((resolve) => hangingServer.listen(0, '127.0.0.1', resolve));
    const port = (hangingServer.address() as AddressInfo).port;
    try {
      const result = await httpVoiceToken({
        endpoint: `http://127.0.0.1:${port}`,
        timeoutMs: 50,
      });
      expect(result).toEqual({ ok: false, code: 'unreachable' });
    } finally {
      hangingServer.closeAllConnections();
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    }

    // 2. Engine recovers when a reconnect token fetch stalls once then succeeds on the next attempt.
    server = new LocalWsServer();
    const wsUrl = await server.start();
    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    let tokenCalls = 0;

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      tokenTimeoutMs: 50,
      reconnectDelayMs: 10,
      finishTimeoutMs: 3000,
      fetchToken: async ({ signal } = {}) => {
        tokenCalls += 1;
        if (tokenCalls === 2) {
          // Hang until aborted by tokenTimeoutMs.
          return new Promise((resolve) => {
            signal?.addEventListener('abort', () => resolve({ ok: false, code: 'unreachable' }), {
              once: true,
            });
          });
        }
        return { ok: true, token: `tok_rec_${tokenCalls}` };
      },
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        return {
          ok: true,
          handle: { usingDefaultFallback: false, stop: async () => {} },
        };
      },
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    conn1.sendJson({ message_type: 'session_started' });
    emitChunk({ kind: 'audio', pcm16_base64: 'RETRY_TOKEN_AUDIO', level: 0.4 });
    conn1.close(1011);

    await waitFor(() => server!.connections.length === 2, 3000);
    expect(tokenCalls).toBe(3);
    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });

    const finishPromise = engine.finish();
    await waitFor(() =>
      conn2.received.some((msg) => (msg as { commit?: boolean }).commit === true),
    );
    conn2.sendJson({ message_type: 'committed_transcript', text: 'token recovered' });
    expect(await finishPromise).toBe('token recovered');

    // 3. Silent discard during handshake wait emits no problems and triggers no reconnects.
    const discardProblems: VoiceProblem[] = [];
    const discardStops: Array<{ flush?: boolean } | undefined> = [];
    let discardTokens = 0;
    const discardEngine = new ElevenLabsVoiceEngine({
      wsUrl,
      handshakeTimeoutMs: 40,
      reconnectDelayMs: 5,
      fetchToken: async () => {
        discardTokens += 1;
        return { ok: true, token: `tok_disc_${discardTokens}` };
      },
      startAudio: async () => ({
        ok: true,
        handle: {
          usingDefaultFallback: false,
          stop: async (opts) => {
            discardStops.push(opts);
          },
        },
      }),
    });
    discardEngine.onProblem((p) => discardProblems.push(p));

    const beforeDiscardConns = server.connections.length;
    await discardEngine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === beforeDiscardConns + 1);
    await discardEngine.discard();
    await new Promise((r) => setTimeout(r, 90));
    expect(discardProblems).toEqual([]);
    expect(discardTokens).toBe(1);
    expect(discardStops).toEqual([{ flush: false }]);
  });
});

function createControlledMockEngine() {
  let textHandler: ((text: string, settled: boolean) => void) | null = null;
  let problemHandler: ((problem: VoiceProblem) => void) | null = null;
  let resolveStart!: (value: { usingDefaultFallback: boolean }) => void;
  let rejectStart!: (error: unknown) => void;
  const discard = vi.fn(async () => {});
  const finish = vi.fn(async () => '');

  const engine: VoiceEngine = {
    start: (_options: VoiceEngineStartOptions) =>
      new Promise((resolve, reject) => {
        resolveStart = resolve;
        rejectStart = reject;
      }),
    finish,
    discard,
    onText: (handler) => {
      textHandler = handler;
      return () => {
        if (textHandler === handler) textHandler = null;
      };
    },
    onLevel: () => () => {},
    onProblem: (handler) => {
      problemHandler = handler;
      return () => {
        if (problemHandler === handler) problemHandler = null;
      };
    },
  };

  return {
    engine,
    discard,
    finish,
    emitText: (text: string, settled: boolean) => textHandler?.(text, settled),
    emitProblem: (problem: VoiceProblem) => problemHandler?.(problem),
    resolveStart: (usingDefaultFallback = false) => resolveStart({ usingDefaultFallback }),
    rejectStart: (error: unknown) => rejectStart(error),
  };
}

function createTarget(ownerKey: string, appliedTexts: string[]): DictationTarget {
  return {
    ownerKey,
    beforeText: '',
    beforeReferences: [],
    selectionStart: 0,
    selectionEnd: 0,
    apply: (text) => {
      appliedTexts.push(text);
    },
  };
}

describe('VoiceDictationController ownership and recovery invariants', () => {
  it('retains already-transcribed text with term fixes applied when the engine reports a mid-stream problem', async () => {
    const controller = new VoiceDictationController();
    const mock = createControlledMockEngine();
    const appliedTexts: string[] = [];

    const startPromise = controller.start({
      engine: mock.engine,
      target: createTarget('composer-a', appliedTexts),
      startOptions: {
        terms: ['ParaView'],
        strength: 'normal',
      },
      fixList: [{ term: 'ParaView', sounds: ['para view'], mine: true }],
    });
    mock.resolveStart();
    await startPromise;

    mock.emitText('open para view now', false);
    mock.emitProblem({ code: 'elevenlabs_unreachable' });

    expect(appliedTexts[appliedTexts.length - 1]).toBe('open ParaView now');
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(controller.getSnapshot().problem?.code).toBe('elevenlabs_unreachable');
  });

  it('ignores stale startup rejection from a superseded owner without clobbering the new owner', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();
    const engineB = createControlledMockEngine();

    const startA = controller.start({
      engine: engineA.engine,
      target: createTarget('composer-a', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });

    // Owner B takes over before Owner A's start settles
    const startB = controller.start({
      engine: engineB.engine,
      target: createTarget('composer-b', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });

    // Owner A's startup rejects late; Owner B succeeds
    engineA.rejectStart({ code: 'capture_failed' });
    engineB.resolveStart();

    expect(await startA).toBe(false);
    expect(await startB).toBe(true);
    expect(engineA.discard).toHaveBeenCalled();

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('listening');
    expect(snap.ownerKey).toBe('composer-b');
    expect(snap.problem).toBeNull();
  });

  it('finishIfOwner only finishes the matching owner and leaves an unrelated composer recording', async () => {
    const controller = new VoiceDictationController();
    const mock = createControlledMockEngine();
    mock.finish.mockResolvedValue('kept text');
    const appliedTexts: string[] = [];

    const startPromise = controller.start({
      engine: mock.engine,
      target: createTarget('composer-a::sess-1', appliedTexts),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    mock.resolveStart();
    await startPromise;

    // An unrelated composer unmounting/changing scope must NOT stop composer-a.
    await controller.finishIfOwner('composer-b::sess-2');
    expect(mock.finish).not.toHaveBeenCalled();
    expect(controller.getSnapshot().phase).toBe('listening');
    expect(controller.getSnapshot().ownerKey).toBe('composer-a::sess-1');

    // Only composer-a departing finishes composer-a cleanly.
    await controller.finishIfOwner('composer-a::sess-1');
    expect(mock.finish).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().phase).toBe('idle');
    expect(appliedTexts[appliedTexts.length - 1]).toBe('kept text');
  });

  it('preserves A final words when switching A -> B and starting B while A is still finishing', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();
    const engineB = createControlledMockEngine();

    let resolveFinishA!: (text: string) => void;
    engineA.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA = resolve;
        }),
    );

    const draftA: string[] = [];
    const draftB: string[] = [];

    const startA = controller.start({
      engine: engineA.engine,
      target: createTarget('sess-a', draftA),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA.resolveStart();
    await startA;
    engineA.emitText('first part', false);

    // Departing A triggers finish() -> enters finishing phase
    const finishA = controller.finishIfOwner('sess-a');
    expect(controller.getSnapshot().phase).toBe('finishing');

    // Immediately press mic in B while A is still finishing
    const startB = controller.start({
      engine: engineB.engine,
      target: createTarget('sess-b', draftB),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });

    // A must NOT be discarded while finishing
    expect(engineA.discard).not.toHaveBeenCalled();

    // A's final transcript arrives -> routed to A, then B starts cleanly
    resolveFinishA('first part and final words');
    await finishA;

    await waitFor(() => controller.getSnapshot().ownerKey === 'sess-b');
    engineB.resolveStart();
    expect(await startB).toBe(true);

    expect(draftA[draftA.length - 1]).toBe('first part and final words');
    expect(controller.getSnapshot().phase).toBe('listening');
    expect(controller.getSnapshot().ownerKey).toBe('sess-b');
  });

  it('serializes competing start() calls so superseded callers yield without starting their engine', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();
    const engineB = createControlledMockEngine();
    const engineC = createControlledMockEngine();
    const startSpyB = vi.spyOn(engineB.engine, 'start');

    let resolveFinishA!: (text: string) => void;
    engineA.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA = resolve;
        }),
    );

    const startA = controller.start({
      engine: engineA.engine,
      target: createTarget('sess-a', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA.resolveStart();
    await startA;

    const finishA = controller.finish();
    const startB = controller.start({
      engine: engineB.engine,
      target: createTarget('sess-b', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    const startC = controller.start({
      engine: engineC.engine,
      target: createTarget('sess-c', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });

    resolveFinishA('done A');
    await finishA;

    await waitFor(() => controller.getSnapshot().ownerKey === 'sess-c');
    engineC.resolveStart();

    expect(await startB).toBe(false);
    expect(startSpyB).not.toHaveBeenCalled();
    expect(await startC).toBe(true);
    expect(controller.getSnapshot().ownerKey).toBe('sess-c');
  });

  it('does not overwrite newer edits when A reopens and is edited before finish() settles', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();

    let resolveFinishA!: (text: string) => void;
    engineA.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA = resolve;
        }),
    );

    let liveDraft = '';
    const applySpy = vi.fn((text: string) => {
      liveDraft = text;
    });

    const startA = controller.start({
      engine: engineA.engine,
      target: {
        ownerKey: 'sess-a',
        beforeText: '',
        beforeReferences: [],
        selectionStart: 0,
        selectionEnd: 0,
        readCurrent: () => ({ text: liveDraft, references: [] }),
        apply: applySpy,
      },
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA.resolveStart();
    await startA;
    engineA.emitText('partial draft', false);
    expect(liveDraft).toBe('partial draft');

    const finishPromise = controller.finish();

    // User reopens A and replaces the draft before finish() settles
    liveDraft = 'manual replacement after reopen';
    resolveFinishA('stale final words');
    await finishPromise;

    expect(liveDraft).toBe('manual replacement after reopen');
  });

  it('routes transient new-conversation dictation to the held draft across remount and drops cleanly when closed', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();

    let resolveFinishA!: (text: string) => void;
    engineA.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA = resolve;
        }),
    );

    // Held draft survives a composer layout remount (no sessionStorage needed).
    let heldDraft = 'Draft: ';
    let sameWorkspaceActive = true;
    const heldApply = vi.fn((text: string) => {
      if (sameWorkspaceActive) heldDraft = text;
    });

    const startA = controller.start({
      engine: engineA.engine,
      target: {
        ownerKey: 'new:ws-1',
        beforeText: heldDraft,
        beforeReferences: [],
        selectionStart: heldDraft.length,
        selectionEnd: heldDraft.length,
        readCurrent: () => (sameWorkspaceActive ? { text: heldDraft, references: [] } : null),
        apply: heldApply,
      },
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA.resolveStart();
    await startA;

    // Layout remount unmounts composer -> finishIfOwner starts finishing while sameWorkspaceActive stays true.
    const finishRemount = controller.finishIfOwner('new:ws-1');
    resolveFinishA('final words after remount');
    await finishRemount;
    expect(heldDraft).toBe('Draft: final words after remount');

    // Now start again and switch workspace before finish resolves -> must not write or leak.
    const engineB = createControlledMockEngine();
    let resolveFinishB!: (text: string) => void;
    engineB.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishB = resolve;
        }),
    );
    const leakedWrites: string[] = [];
    const startB = controller.start({
      engine: engineB.engine,
      target: {
        ownerKey: 'new:ws-1',
        beforeText: '',
        beforeReferences: [],
        selectionStart: 0,
        selectionEnd: 0,
        readCurrent: () => (sameWorkspaceActive ? { text: '', references: [] } : null),
        apply: (text) => leakedWrites.push(text),
      },
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineB.resolveStart();
    await startB;

    const finishSwitch = controller.finishIfOwner('new:ws-1');
    sameWorkspaceActive = false;
    resolveFinishB('must not leak');
    await finishSwitch;
    expect(leakedWrites).toEqual([]);
  });

  it('cancels a queued start for B on finishIfOwner(B) or shouldStart()=false without disturbing A or a newer C', async () => {
    const controller = new VoiceDictationController();
    const engineA = createControlledMockEngine();
    const engineB = createControlledMockEngine();
    const engineC = createControlledMockEngine();
    const startSpyB = vi.spyOn(engineB.engine, 'start');

    let resolveFinishA!: (text: string) => void;
    engineA.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA = resolve;
        }),
    );

    const draftA: string[] = [];
    const startA = controller.start({
      engine: engineA.engine,
      target: createTarget('sess-a', draftA),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA.resolveStart();
    await startA;

    const finishA = controller.finishIfOwner('sess-a');
    expect(controller.getSnapshot().phase).toBe('finishing');

    // B queues behind A's finish, then unmounts / releases hold before A settles.
    const startB = controller.start({
      engine: engineB.engine,
      target: createTarget('sess-b', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    await controller.finishIfOwner('sess-b');

    // A finishes undisturbed; B must NOT wake up into an invisible mic.
    resolveFinishA('preserved A final');
    await finishA;
    expect(await startB).toBe(false);
    expect(startSpyB).not.toHaveBeenCalled();
    expect(draftA[draftA.length - 1]).toBe('preserved A final');
    expect(controller.getSnapshot().phase).toBe('idle');

    // Now test B queued, then C supersedes B, then B calls finishIfOwner(B): C must still start!
    const engineA2 = createControlledMockEngine();
    const engineB2 = createControlledMockEngine();
    const startSpyB2 = vi.spyOn(engineB2.engine, 'start');
    let resolveFinishA2!: (text: string) => void;
    engineA2.finish.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveFinishA2 = resolve;
        }),
    );

    const startA2 = controller.start({
      engine: engineA2.engine,
      target: createTarget('sess-a2', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    engineA2.resolveStart();
    await startA2;

    const finishA2 = controller.finish();
    const startB2 = controller.start({
      engine: engineB2.engine,
      target: createTarget('sess-b2', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
    });
    const startC = controller.start({
      engine: engineC.engine,
      target: createTarget('sess-c', []),
      startOptions: { terms: [], strength: 'off' },
      fixList: [],
      shouldStart: () => true,
    });
    // B2 departing must not cancel C's queued request
    await controller.finishIfOwner('sess-b2');

    resolveFinishA2('done A2');
    await finishA2;

    await waitFor(() => controller.getSnapshot().ownerKey === 'sess-c');
    engineC.resolveStart();
    expect(await startB2).toBe(false);
    expect(startSpyB2).not.toHaveBeenCalled();
    expect(await startC).toBe(true);
    expect(controller.getSnapshot().ownerKey).toBe('sess-c');
  });
});

describe('Browser audio lifecycle and bounded reconnect contracts', () => {
  let server: LocalWsServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
  });

  it('finish() flushes tail audio in order before commit; discard() drops without flushing', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let emitChunk!: (chunk: VoiceCaptureChunk) => void;
    const stopCalls: Array<boolean | undefined> = [];
    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: 'tok-flush' }),
      startAudio: async (onChunk) => {
        emitChunk = onChunk;
        const handle: AudioSourceHandle = {
          usingDefaultFallback: false,
          stop: async (opts) => {
            stopCalls.push(opts?.flush);
            if (opts?.flush) {
              emitChunk({ kind: 'audio', pcm16_base64: 'TAIL_PARTIAL', level: 0.3 });
            }
          },
        };
        return { ok: true, handle };
      },
      reconnectDelayMs: 10,
      finishTimeoutMs: 1500,
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn = server.connections[0]!;
    conn.sendJson({ message_type: 'session_started' });

    emitChunk({ kind: 'audio', pcm16_base64: 'FULL_1', level: 0.5 });
    await waitFor(() =>
      conn.received.some((m) => (m as { audio_base_64?: string }).audio_base_64 === 'FULL_1'),
    );

    const finishPromise = engine.finish();
    await waitFor(() => conn.received.some((m) => (m as { commit?: boolean }).commit === true));

    const payloads = conn.received as Array<{ audio_base_64?: string; commit?: boolean }>;
    const fullIdx = payloads.findIndex((m) => m.audio_base_64 === 'FULL_1');
    const tailIdx = payloads.findIndex((m) => m.audio_base_64 === 'TAIL_PARTIAL');
    const commitIdx = payloads.findIndex((m) => m.commit === true);
    expect(stopCalls).toEqual([true]);
    expect(fullIdx).toBeGreaterThanOrEqual(0);
    expect(tailIdx).toBeGreaterThan(fullIdx);
    expect(commitIdx).toBeGreaterThan(tailIdx);

    conn.sendJson({ message_type: 'committed_transcript', text: 'complete tail' });
    expect(await finishPromise).toBe('complete tail');

    // Now verify discard passes flush=false and never sends buffered audio.
    stopCalls.length = 0;
    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 2);
    const conn2 = server.connections[1]!;
    conn2.sendJson({ message_type: 'session_started' });
    await engine.discard();
    expect(stopCalls).toEqual([false]);
    expect(
      conn2.received.some((m) => (m as { audio_base_64?: string }).audio_base_64 === 'TAIL_PARTIAL'),
    ).toBe(false);
  });

  it('cleans up capture and surfaces elevenlabs_unreachable when WebSocket constructor throws on initial connect or reconnect', async () => {
    const initialStop = vi.fn(async () => {});
    const initialEngine = new ElevenLabsVoiceEngine({
      wsUrl: 'ws://127.0.0.1:1/realtime',
      fetchToken: async () => ({ ok: true, token: 'tok-ctor-fail' }),
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: initialStop },
      }),
      createWebSocket: () => {
        throw new Error('SecurityError: blocked');
      },
    });

    await expect(initialEngine.start({ terms: [], strength: 'off' })).rejects.toMatchObject({
      code: 'elevenlabs_unreachable',
    });
    expect(initialStop).toHaveBeenCalledWith({ flush: false });

    // Reconnect constructor throw: preserves transcript, stops audio, emits problem.
    server = new LocalWsServer();
    const wsUrl = await server.start();
    let wsCreateCount = 0;
    const reconnectStop = vi.fn(async () => {});
    const problems: VoiceProblem[] = [];
    const texts: Array<{ text: string; settled: boolean }> = [];

    const reconnectEngine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => ({ ok: true, token: `tok-${wsCreateCount}` }),
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: reconnectStop },
      }),
      createWebSocket: (url) => {
        wsCreateCount += 1;
        if (wsCreateCount >= 2) {
          throw new Error('SecurityError: blocked on reconnect');
        }
        return new WebSocket(url) as unknown as import('./elevenlabs').WebSocketLike;
      },
      reconnectDelayMs: 10,
    });
    reconnectEngine.onProblem((p) => problems.push(p));
    reconnectEngine.onText((text, settled) => texts.push({ text, settled }));

    await reconnectEngine.start({ terms: [], strength: 'off' });
    await waitFor(() => server!.connections.length === 1);
    const conn1 = server.connections[0]!;
    conn1.sendJson({ message_type: 'session_started' });
    conn1.sendJson({ message_type: 'partial_transcript', text: 'kept before drop' });
    await waitFor(() => texts.some((t) => t.text === 'kept before drop'));

    conn1.close(1006);
    await waitFor(() => problems.length === 1, 2000);
    expect(problems[0]?.code).toBe('elevenlabs_unreachable');
    expect(reconnectStop).toHaveBeenCalledWith({ flush: false });
    expect(texts[texts.length - 1]).toEqual({ text: 'kept before drop', settled: true });
  });

  it('bounds repeated post-handshake no-progress reconnects and resets only on meaningful recovery', async () => {
    server = new LocalWsServer();
    const wsUrl = await server.start();

    let tokenCalls = 0;
    const stopAudio = vi.fn(async () => {});
    const problems: VoiceProblem[] = [];
    const settledTexts: string[] = [];

    // Every connection sends session_started, then replays an identical/empty partial and rate_limited.
    server.onConnection = (conn) => {
      conn.sendJson({ message_type: 'session_started' });
      if (server!.connections.length === 1) {
        conn.sendJson({ message_type: 'partial_transcript', text: 'preserved partial' });
      } else {
        // Replaying the same or shorter partial must NOT reset reconnectAttempts.
        conn.sendJson({ message_type: 'partial_transcript', text: 'preserved' });
        conn.sendJson({ message_type: 'partial_transcript', text: 'preserved partial' });
      }
      setTimeout(() => {
        conn.sendJson({ message_type: 'rate_limited', error: 'too many requests' });
      }, 10);
    };

    const engine = new ElevenLabsVoiceEngine({
      wsUrl,
      fetchToken: async () => {
        tokenCalls += 1;
        return { ok: true, token: `tok-${tokenCalls}` };
      },
      startAudio: async () => ({
        ok: true,
        handle: { usingDefaultFallback: false, stop: stopAudio },
      }),
      reconnectDelayMs: 10,
    });
    engine.onProblem((p) => problems.push(p));
    engine.onText((text, settled) => {
      if (settled) settledTexts.push(text);
    });

    await engine.start({ terms: [], strength: 'off' });
    await waitFor(() => problems.length === 1, 3000);

    // 1 initial token + ELEVENLABS_MAX_RECONNECT_ATTEMPTS retries, then stops.
    expect(tokenCalls).toBe(1 + ELEVENLABS_MAX_RECONNECT_ATTEMPTS);
    expect(problems[0]?.code).toBe('elevenlabs_unreachable');
    expect(stopAudio).toHaveBeenCalledWith({ flush: false });
    expect(settledTexts[settledTexts.length - 1]).toBe('preserved partial');
  });

  it('browser capture cleans up tracks/context on AudioContext or createMediaStreamSource or stalled resume failure', async () => {
    const origWindow = globalThis.window;
    const origNavigator = globalThis.navigator;

    const makeTrack = () => ({ stop: vi.fn() });
    const restoreGlobals = () => {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
    };

    try {
      // Case A: new AudioContext() throws synchronously -> media track still stopped.
      const trackA = makeTrack();
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          mediaDevices: {
            getUserMedia: async () => ({ getTracks: () => [trackA] }),
          },
        },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          isSecureContext: true,
          location: { hostname: '127.0.0.1' },
          AudioContext: class {
            constructor() {
              throw new Error('AudioContext failed');
            }
          },
        },
        configurable: true,
      });

      const resA = await startBrowserAudioCapture({
        deviceId: null,
        mode: 'pcm',
        onChunk: () => {},
      });
      expect(resA).toEqual({ ok: false, problem: { code: 'capture_failed' } });
      expect(trackA.stop).toHaveBeenCalledOnce();

      // Case B: createMediaStreamSource throws -> track stopped AND ctx.close called.
      const trackB = makeTrack();
      const closeB = vi.fn(async () => {});
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          mediaDevices: {
            getUserMedia: async () => ({ getTracks: () => [trackB] }),
          },
        },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          isSecureContext: true,
          location: { hostname: '127.0.0.1' },
          AudioContext: class {
            state = 'running';
            close = closeB;
            createMediaStreamSource() {
              throw new Error('bad stream');
            }
          },
        },
        configurable: true,
      });

      const resB = await startBrowserAudioCapture({
        deviceId: null,
        mode: 'pcm',
        onChunk: () => {},
      });
      expect(resB).toEqual({ ok: false, problem: { code: 'capture_failed' } });
      expect(trackB.stop).toHaveBeenCalledOnce();
      expect(closeB).toHaveBeenCalledOnce();

      // Case C: stalled ctx.resume() hits bounded setupTimeoutMs -> releases track & ctx.
      const trackC = makeTrack();
      const closeC = vi.fn(async () => {});
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          mediaDevices: {
            getUserMedia: async () => ({ getTracks: () => [trackC] }),
          },
        },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'window', {
        value: {
          isSecureContext: true,
          location: { hostname: '127.0.0.1' },
          AudioContext: class {
            state = 'suspended';
            close = closeC;
            resume() {
              return new Promise(() => {});
            }
          },
        },
        configurable: true,
      });

      const resC = await startBrowserAudioCapture({
        deviceId: null,
        mode: 'pcm',
        onChunk: () => {},
        setupTimeoutMs: 30,
      });
      expect(resC).toEqual({ ok: false, problem: { code: 'capture_failed' } });
      expect(trackC.stop).toHaveBeenCalledOnce();
      expect(closeC).toHaveBeenCalledOnce();
    } finally {
      restoreGlobals();
    }
  });

  it('WORKLET_SOURCE drains a partial tail (< 1600 samples) before flushed on flush, and drops it on abort', () => {
    // Evaluate WORKLET_SOURCE against a minimal AudioWorkletGlobalScope harness.
    let RegisteredCtor: (new (opts: unknown) => {
      port: {
        onmessage: ((ev: { data: unknown }) => void) | null;
        postMessage: (msg: unknown) => void;
      };
      process: (inputs: Float32Array[][]) => boolean;
    }) | null = null;

    const posted: Array<{ kind: string; pcm16?: ArrayBuffer }> = [];
    class MockAudioWorkletProcessor {
      port = {
        onmessage: null as ((ev: { data: unknown }) => void) | null,
        postMessage: (msg: unknown) => {
          posted.push(msg as { kind: string; pcm16?: ArrayBuffer });
        },
      };
    }

    const factory = new Function(
      'AudioWorkletProcessor',
      'registerProcessor',
      'sampleRate',
      WORKLET_SOURCE,
    );
    factory(
      MockAudioWorkletProcessor,
      (_name: string, ctor: typeof RegisteredCtor) => {
        RegisteredCtor = ctor;
      },
      16000,
    );
    expect(RegisteredCtor).not.toBeNull();

    // Feed 1600 + 300 samples -> 1 full chunk during process(), then 300-sample tail on flush.
    const proc = new RegisteredCtor!({
      processorOptions: { targetRate: 16000, mode: 'pcm', chunkSize: 1600 },
    });
    const block1900 = new Float32Array(1900).fill(0.25);
    expect(proc.process([[block1900]])).toBe(true);
    expect(posted.length).toBe(1);
    expect(posted[0]?.kind).toBe('audio');
    expect(new Int16Array(posted[0]!.pcm16!).length).toBe(1600);

    proc.port.onmessage?.({ data: { kind: 'flush' } });
    expect(posted.length).toBe(3);
    expect(posted[1]?.kind).toBe('audio');
    expect(new Int16Array(posted[1]!.pcm16!).length).toBe(300);
    expect(posted[2]?.kind).toBe('flushed');
    expect(proc.process([[new Float32Array(128)]])).toBe(false);

    // Abort must drop buffered partial samples without posting audio.
    posted.length = 0;
    const proc2 = new RegisteredCtor!({
      processorOptions: { targetRate: 16000, mode: 'pcm', chunkSize: 1600 },
    });
    proc2.process([[new Float32Array(400).fill(0.25)]]);
    expect(posted.length).toBe(0);
    proc2.port.onmessage?.({ data: { kind: 'abort' } });
    expect(posted.length).toBe(0);
    expect(proc2.process([[new Float32Array(128)]])).toBe(false);
  });

  it('Desktop ElevenLabs capture aborts pending permission immediately by sessionId, isolates late handles, and preserves Finish tail drain', async () => {
    const stoppedIds: string[] = [];
    const chunksA: VoiceCaptureChunk[] = [];
    const chunksB: VoiceCaptureChunk[] = [];

    let emitA!: (chunk: VoiceCaptureChunk) => void;
    let resolveStartA!: (
      value: { ok: true; using_default_fallback: boolean } | { ok: false; problem: VoiceProblem },
    ) => void;

    const controllerA = new AbortController();
    const removeSpy = vi.spyOn(controllerA.signal, 'removeEventListener');

    const startA = startDesktopCaptureAudio({
      deviceId: null,
      pauseMedia: false,
      onChunk: (chunk) => chunksA.push(chunk),
      signal: controllerA.signal,
      createCaptureId: () => 'cap-old',
      captureStart: async (opts) => {
        emitA = opts.onChunk;
        return new Promise((resolve) => {
          resolveStartA = resolve;
        });
      },
      captureStop: async (sessionId) => {
        stoppedIds.push(sessionId);
      },
    });

    // Discard / timeout aborts while voiceCaptureStart('cap-old') is still awaiting OS permission.
    controllerA.abort();
    expect(stoppedIds).toEqual(['cap-old']);

    // A new capture starts with a fresh sessionId while 'cap-old' has not yet resolved.
    let emitB!: (chunk: VoiceCaptureChunk) => void;
    let emitTailOnStopB = false;
    const startB = await startDesktopCaptureAudio({
      deviceId: null,
      pauseMedia: false,
      onChunk: (chunk) => chunksB.push(chunk),
      createCaptureId: () => 'cap-new',
      captureStart: async (opts) => {
        emitB = opts.onChunk;
        return { ok: true, using_default_fallback: false };
      },
      captureStop: async (sessionId) => {
        stoppedIds.push(sessionId);
        if (sessionId === 'cap-new' && emitTailOnStopB) {
          emitB({ kind: 'audio', pcm16_base64: 'DESKTOP_TAIL', level: 0.4 });
        }
      },
    });
    expect(startB.ok).toBe(true);

    // Late permission grant for 'cap-old' arrives + stray chunk -> drops chunk, stops ONLY 'cap-old',
    // removes abort listener, and leaves 'cap-new' untouched.
    emitA({ kind: 'audio', pcm16_base64: 'STALE_CHUNK', level: 0.5 });
    resolveStartA({ ok: true, using_default_fallback: false });
    const resultA = await startA;
    expect(resultA).toEqual({ ok: false, problem: { code: 'capture_failed' } });
    expect(chunksA).toEqual([]);
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(stoppedIds).toEqual(['cap-old', 'cap-old']);

    // Normal Finish on 'cap-new' ({ flush: true }) preserves tail audio emitted before captureStop resolves.
    emitTailOnStopB = true;
    if (startB.ok) {
      await startB.handle.stop({ flush: true });
    }
    expect(chunksB).toEqual([{ kind: 'audio', pcm16_base64: 'DESKTOP_TAIL', level: 0.4 }]);
    expect(stoppedIds).toEqual(['cap-old', 'cap-old', 'cap-new']);

    // Post-stop noise on 'cap-new' is ignored.
    emitB({ kind: 'audio', pcm16_base64: 'AFTER_STOP', level: 0.1 });
    expect(chunksB).toHaveLength(1);

    // Active Discard ({ flush: false }) stops forwarding chunks BEFORE calling captureStop.
    const chunksC: VoiceCaptureChunk[] = [];
    let emitC!: (chunk: VoiceCaptureChunk) => void;
    const startC = await startDesktopCaptureAudio({
      deviceId: null,
      pauseMedia: false,
      onChunk: (chunk) => chunksC.push(chunk),
      createCaptureId: () => 'cap-discard',
      captureStart: async (opts) => {
        emitC = opts.onChunk;
        return { ok: true, using_default_fallback: false };
      },
      captureStop: async (sessionId) => {
        stoppedIds.push(sessionId);
        emitC({ kind: 'audio', pcm16_base64: 'DISCARDED_TAIL', level: 0.2 });
      },
    });
    expect(startC.ok).toBe(true);
    if (startC.ok) {
      await startC.handle.stop({ flush: false });
    }
    expect(chunksC).toEqual([]);
    expect(stoppedIds[stoppedIds.length - 1]).toBe('cap-discard');
  });

  it('offers the exact 32 Nemotron 3.5 out-of-box locales and formats ElevenLabs language_code', () => {
    const codes = MULTILINGUAL_VOICE_LANGUAGES.map((entry) => entry.code);
    expect(codes).toHaveLength(32);
    expect(codes).toEqual([
      'en-US',
      'en-GB',
      'es-US',
      'es-ES',
      'fr-FR',
      'fr-CA',
      'it-IT',
      'pt-BR',
      'pt-PT',
      'nl-NL',
      'de-DE',
      'tr-TR',
      'ru-RU',
      'ar-AR',
      'hi-IN',
      'ja-JP',
      'ko-KR',
      'vi-VN',
      'uk-UA',
      'pl-PL',
      'sv-SE',
      'cs-CZ',
      'nb-NO',
      'da-DK',
      'bg-BG',
      'fi-FI',
      'hr-HR',
      'sk-SK',
      'zh-CN',
      'hu-HU',
      'ro-RO',
      'et-EE',
    ]);

    // Excludes the 8 adaptation-ready locales requiring fine-tuning
    for (const excluded of ['el-GR', 'lt-LT', 'lv-LV', 'mt-MT', 'sl-SI', 'he-IL', 'th-TH', 'nn-NO']) {
      expect(codes).not.toContain(excluded);
    }

    // App locale mapping, regional preservation, legacy upgrades, and unavailable UI locale fallback
    expect(resolveVoiceLanguage(null, 'ja')).toBe('ja-JP');
    expect(resolveVoiceLanguage(null, 'es')).toBe('es-ES');
    expect(resolveVoiceLanguage(null, 'el')).toBe('en-US');
    expect(resolveVoiceLanguage('es-US', 'en')).toBe('es-US');
    expect(resolveVoiceLanguage('fr-CA', 'en')).toBe('fr-CA');
    expect(resolveVoiceLanguage('es-MX', 'en')).toBe('es-US');
    expect(resolveVoiceLanguage('es', 'en')).toBe('es-ES');
    expect(resolveVoiceLanguage('el', 'ja')).toBe('ja-JP');
    expect(resolveVoiceLanguage('el', 'el')).toBe('en-US');

    // ElevenLabs language_code: ISO-639 when explicitly set, omitted when unset
    expect(resolveElevenLabsLanguageCode(null)).toBeUndefined();
    expect(resolveElevenLabsLanguageCode('auto')).toBeUndefined();
    expect(resolveElevenLabsLanguageCode('ja-JP')).toBe('ja');
    expect(resolveElevenLabsLanguageCode('es-US')).toBe('es');
    expect(resolveElevenLabsLanguageCode('en-GB')).toBe('en');

    const withJa = new URL(
      buildElevenLabsRealtimeUrl({
        baseUrl: 'ws://127.0.0.1:9999/v1/speech-to-text/realtime',
        token: 'tok-ja',
        language: 'ja-JP',
        keyterms: [],
      }),
    );
    expect(withJa.searchParams.get('language_code')).toBe('ja');

    const omitted = new URL(
      buildElevenLabsRealtimeUrl({
        baseUrl: 'ws://127.0.0.1:9999/v1/speech-to-text/realtime',
        token: 'tok-auto',
        keyterms: [],
      }),
    );
    expect(omitted.searchParams.has('language_code')).toBe(false);
  });
});

