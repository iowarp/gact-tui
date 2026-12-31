/**
 * Stands in for `views/anam-sdk.js` of the talking-face plugin, which is Anam's SDK: the same
 * names, no network. What the page asks of it is in `data-sdk` of the page's body, for the
 * journey, and the session token is the address of the journey's own service, which hears of the
 * end of a session.
 */

export const AnamEvent = {
  SESSION_READY: 'SESSION_READY',
  CONNECTION_CLOSED: 'CONNECTION_CLOSED',
  MESSAGE_DELIVERY_FAILED: 'MESSAGE_DELIVERY_FAILED',
  SERVER_WARNING: 'SERVER_WARNING',
};
export const ConnectionClosedCode = {
  NORMAL: 'CONNECTION_CLOSED_CODE_NORMAL',
  WEBRTC_FAILURE: 'CONNECTION_CLOSED_CODE_WEBRTC_FAILURE',
  SIGNALLING_CLIENT_CONNECTION_FAILURE:
    'CONNECTION_CLOSED_CODE_SIGNALLING_CLIENT_CONNECTION_FAILURE',
};

const did = [];
function note(what, text = '') {
  did.push({ what, text, at: Date.now() });
  document.body.dataset.sdk = JSON.stringify(did);
}

/** A face of a few circles, as a video stream. */
function picture() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
  const pen = canvas.getContext('2d');
  const disc = (x, y, radius, colour) => {
    pen.fillStyle = colour;
    pen.beginPath();
    pen.arc(x, y, radius, 0, 7);
    pen.fill();
  };
  setInterval(() => {
    pen.fillStyle = '#31566b';
    pen.fillRect(0, 0, 640, 480);
    disc(320, 230, 130, '#e8b998');
    disc(275, 205, 12, '#222');
    disc(365, 205, 12, '#222');
    disc(320, 285, 12 + 8 * Math.sin(Date.now() / 90), '#8c3b3b');
  }, 50);
  return canvas.captureStream();
}

export function createClient(token, options) {
  if (!options.disableInputAudio) throw new Error('The page has no microphone.');
  const heard = {};
  const tell = (event, ...said) => heard[event]?.(...said);
  let streams = 0;
  return {
    addListener: (event, listener) => {
      heard[event] = listener;
    },
    async streamToVideoElement(id) {
      if (token.endsWith('/used-up'))
        throw Object.assign(new Error('Usage limit reached, please upgrade your plan'), {
          code: 'CLIENT_ERROR_CODE_USAGE_LIMIT_REACHED',
        });
      document.getElementById(id).srcObject = picture();
      note('started');
      setTimeout(() => tell(AnamEvent.SESSION_READY, 'session'), 200);
    },
    createTalkMessageStream() {
      const id = `stream-${(streams += 1)}`;
      let active = true;
      return {
        getCorrelationId: () => id,
        isActive: () => active,
        async streamMessageChunk(text, last) {
          if (!active) throw new Error('Talk stream is not in an active state');
          active = !last;
          note('said', text.trim());
        },
        async endMessage() {
          active = false;
          note('stream ended');
        },
      };
    },
    interruptPersona: () => note('interrupted'),
    async stopStreaming() {
      note('stopped');
      tell(AnamEvent.CONNECTION_CLOSED, ConnectionClosedCode.NORMAL);
      await fetch(`${token}/stopped`, { method: 'POST', mode: 'no-cors', keepalive: true });
    },
  };
}
