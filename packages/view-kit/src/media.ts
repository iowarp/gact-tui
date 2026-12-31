import type { ViewParams, ViewRequestId, ViewResult } from '@clio/core/v3';
import type { CallOptions } from './client.js';

/**
 * The microphone, the camera and live connections in a page.
 *
 * A browser opens neither device for a document without an origin, which a page is. CLIO opens
 * them and sends what they give; this makes a `MediaStream` of it again, and puts it where a
 * library looks for one: `navigator.mediaDevices.getUserMedia`.
 */

type Kind = ViewParams<'clio/media'>['kind'];
type Sent = { id: ViewRequestId; answer: Promise<ViewResult<'clio/media'>> };

/** One stream while it runs: what takes its data, and what ends it. */
interface Running {
  data: (bytes: ArrayBuffer) => void;
  end: () => void;
}

/** Plays the runs of samples in order; a second behind, it goes on from the newest. */
const PLAYER = `
registerProcessor('clio-microphone', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.runs = [];
    this.at = 0;
    this.port.onmessage = ({ data }) => {
      this.runs.push(new Float32Array(data));
      if (this.runs.reduce((sum, run) => sum + run.length, 0) > sampleRate) {
        this.runs = this.runs.slice(-2);
        this.at = 0;
      }
    };
  }
  process(_inputs, [[out]]) {
    for (let index = 0; index < out.length && this.runs.length; index += 1) {
      out[index] = this.runs[0][this.at];
      this.at += 1;
      if (this.at === this.runs[0].length) {
        this.runs.shift();
        this.at = 0;
      }
    }
    return true;
  }
});`;

async function sound(rate: number): Promise<{ stream: MediaStream; running: Running }> {
  const context = new AudioContext({ sampleRate: rate });
  const address = URL.createObjectURL(new Blob([PLAYER], { type: 'text/javascript' }));
  try {
    await context.audioWorklet.addModule(address);
  } finally {
    URL.revokeObjectURL(address);
  }
  const player = new AudioWorkletNode(context, 'clio-microphone', { numberOfInputs: 0 });
  const out = context.createMediaStreamDestination();
  player.connect(out);
  await context.resume();
  return {
    stream: out.stream,
    running: {
      data: (bytes) => player.port.postMessage(bytes, [bytes]),
      end: () => void context.close(),
    },
  };
}

function pictures(width: number, height: number): { stream: MediaStream; running: Running } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d')!;
  return {
    stream: canvas.captureStream(),
    running: {
      data: (bytes) =>
        void createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })).then((picture) => {
          pen.drawImage(picture, 0, 0);
          picture.close();
        }),
      end: () => undefined,
    },
  };
}

export class ClioMedia {
  private readonly running = new Map<ViewRequestId, Running>();

  public constructor(
    private readonly send: (kind: Kind, options?: CallOptions) => Sent,
    private readonly cancel: (request: ViewRequestId) => void,
  ) {}

  public async open(kind: Kind, options?: CallOptions): Promise<MediaStream> {
    const { id, answer } = this.send(kind, options);
    const { rate = 48_000, width = 640, height = 480 } = await answer;
    const { stream, running } = kind === 'microphone' ? await sound(rate) : pictures(width, height);
    const [track] = stream.getTracks() as [MediaStreamTrack];
    const stop = track.stop.bind(track);
    this.running.set(id, {
      data: running.data,
      end: () => {
        stop();
        running.end();
        // A track a page stops says nothing; one that went by itself does.
        track.dispatchEvent(new Event('ended'));
      },
    });
    track.stop = () => {
      stop();
      if (!this.running.delete(id)) return;
      running.end();
      this.cancel(id);
    };
    return stream;
  }

  public data(id: ViewRequestId, bytes: ArrayBuffer): void {
    this.running.get(id)?.data(bytes);
  }

  public ended(id: ViewRequestId): void {
    const running = this.running.get(id);
    this.running.delete(id);
    running?.end();
  }

  /** Have the page's own `getUserMedia` answer with what CLIO opens. */
  public offer(): void {
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async ({ audio, video } = {}) => {
      const wanted: Kind[] = [
        ...(audio ? (['microphone'] as const) : []),
        ...(video ? (['camera'] as const) : []),
      ];
      if (!wanted.length) throw new TypeError('getUserMedia needs audio or video.');
      const opened: MediaStream[] = [];
      try {
        for (const kind of wanted) opened.push(await this.open(kind));
      } catch (error) {
        for (const stream of opened) for (const track of stream.getTracks()) track.stop();
        // The names a library knows.
        const { message, reason } = error as { message: string; reason?: string };
        const name =
          { refused: 'NotAllowedError', not_found: 'NotFoundError' }[reason ?? ''] ??
          'NotReadableError';
        throw new DOMException(message, name);
      }
      return new MediaStream(opened.flatMap((stream) => stream.getTracks()));
    };
  }
}

let opened = false;
let told: (() => void) | undefined;

/** Call `tell` whenever the page opens a live connection, one before this call included. */
export function onLiveConnection(tell: () => void): void {
  told = tell;
  if (opened) tell();
}

// From the first line of the page on: a library keeps the class it found as it was loaded.
if (typeof RTCPeerConnection === 'function')
  window.RTCPeerConnection = class extends RTCPeerConnection {
    public constructor(...given: ConstructorParameters<typeof RTCPeerConnection>) {
      super(...given);
      opened = true;
      told?.();
    }
  };
