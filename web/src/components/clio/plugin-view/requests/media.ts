import { ViewProtocolError, type ViewParams, type ViewResult } from '@clio/core/v3';
import { brand } from '@brand';
import workletUrl from './media-worklet.js?url&no-inline';

/**
 * The person's microphone or camera for a plugin's page. A browser gives neither to a document
 * without an origin, which a page is, so the app opens them and passes on what they give. That
 * also makes the app the one that shows they are on, and turns them off at once.
 */

export type MediaKind = ViewParams<'clio/media'>['kind'];

export interface PageMedia {
  result: ViewResult<'clio/media'>;
  stop: () => void;
}

/** About 20 ms of sound: short enough to talk with, long enough not to flood the page. */
const RUN_SAMPLES = 1024;
const PICTURE_WIDTH = 640;
const PICTURE_HEIGHT = 480;
const PICTURES_A_SECOND = 24;
const PICTURE_QUALITY = 0.8;

/** The browser's or the computer's own refusal, as the page and its author read it. */
function mediaFailure(error: unknown, kind: MediaKind): ViewProtocolError {
  const name = error instanceof DOMException ? error.name : '';
  // i18n-ignore: errors for the page's author, in English like the protocol
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return new ViewProtocolError(
      'refused',
      `The browser or the computer does not let ${brand.name} use the ${kind}. Allow it there.`,
    );
  // i18n-ignore: errors for the page's author, in English like the protocol
  // WebKit calls it a constraint nothing meets.
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return new ViewProtocolError('not_found', `There is no ${kind}.`);
  // i18n-ignore: errors for the page's author, in English like the protocol
  return new ViewProtocolError('unavailable', `The ${kind} could not be opened: ${String(error)}`);
}

async function microphone(
  stream: MediaStream,
  give: (bytes: ArrayBuffer) => void,
): Promise<PageMedia> {
  const context = new AudioContext();
  const stop = () => void context.close();
  try {
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'clio-page-microphone', {
      numberOfOutputs: 0,
      processorOptions: { size: RUN_SAMPLES },
    });
    node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => give(data);
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
  } catch (error) {
    stop();
    throw error;
  }
  return { result: { mimeType: 'audio/pcm', rate: context.sampleRate }, stop };
}

async function camera(stream: MediaStream, give: (bytes: ArrayBuffer) => void): Promise<PageMedia> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  const { videoWidth: width, videoHeight: height } = video;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext('2d')!;
  let drawing = false;
  const timer = window.setInterval(() => {
    // One picture at a time: a slow computer sends fewer, not a queue of old ones.
    if (drawing) return;
    drawing = true;
    pen.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) =>
        void (blob?.arrayBuffer() ?? Promise.resolve(undefined))
          .then((bytes) => bytes && give(bytes))
          .finally(() => {
            drawing = false;
          }),
      'image/jpeg',
      PICTURE_QUALITY,
    );
  }, 1000 / PICTURES_A_SECOND);
  return {
    result: { mimeType: 'image/jpeg', width, height },
    stop: () => {
      window.clearInterval(timer);
      video.srcObject = null;
    },
  };
}

/**
 * Open one of them.
 *
 * @param give Told each run of samples or picture, until it is stopped.
 * @param ended Told when it went by itself: unplugged, or turned off by the browser.
 * @throws {@link ViewProtocolError} `refused`, `not_found`, `unavailable` or `cancelled`.
 */
export async function openMedia(
  kind: MediaKind,
  give: (bytes: ArrayBuffer) => void,
  ended: () => void,
  signal: AbortSignal,
): Promise<PageMedia> {
  if (!navigator.mediaDevices)
    throw new ViewProtocolError(
      'unavailable',
      // i18n-ignore: an error for the page's author, in English like the protocol
      `A browser opens the ${kind} only at an https address or on this computer.`,
    );
  let stream: MediaStream | undefined;
  let media: PageMedia | undefined;
  let running = true;
  const stop = () => {
    running = false;
    media?.stop();
    for (const track of stream?.getTracks() ?? []) track.stop();
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia(
      kind === 'microphone'
        ? { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
        : { video: { width: { ideal: PICTURE_WIDTH }, height: { ideal: PICTURE_HEIGHT } } },
    );
    for (const track of stream.getTracks())
      track.addEventListener('ended', () => {
        if (!running) return;
        stop();
        ended();
      });
    media = await (kind === 'microphone' ? microphone : camera)(stream, (bytes) => {
      if (running) give(bytes);
    });
    signal.throwIfAborted();
    return { result: media.result, stop };
  } catch (error) {
    stop();
    throw signal.aborted ? signal.reason : mediaFailure(error, kind);
  }
}
