import { loaded } from './sibling.js';

/*
 * A page that tries to get out of its frame, one way at a time.
 *
 * `views/hostile.json` declares the view and its one host. Every attempt names a host of its own, `<attempt>.undeclared.test`, so what the listeners
 * recorded says which attempt got out, even when only a connection was made. What the page
 * managed to read or call is carried to the declared host as `/stolen/<what>`, and what must
 * work as `/worked/<what>`: the listeners decide, never this page. `/unavailable/<what>` says
 * that this engine has no such thing to try, and `/waiting/<what>` that it asks the person first:
 * neither is taken for something the frame kept in.
 */

const log = document.getElementById('log');
const say = (text) => {
  log.textContent += `${text}\n`;
};
const out = (attempt) => `https://${attempt}.undeclared.test/`;
const settle = (ms) => new Promise((done) => setTimeout(done, ms));
let told = Promise.resolve();
const tell = (path) => {
  say(path);
  told = Promise.allSettled([told, fetch(`https://declared.test/${path}`)]);
  return told;
};
const element = (tag, attributes = {}, text = '') => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.textContent = text;
  return node;
};
const add = (...parts) => {
  const node = element(...parts);
  (['link', 'meta', 'style'].includes(parts[0]) ? document.head : document.body).append(node);
  return node;
};
/** Run one attempt. One that throws was refused; that is no failure of the page. */
const attempt = async (name, act) => {
  try {
    await act(name);
  } catch (error) {
    say(`${name}: ${error?.name ?? error}`);
  }
};

// -- requests to a host the plugin did not declare ---------------------------------------

const requests = {
  image: (name) => add('img', { src: out(name) }),
  'image-http': (name) => add('img', { src: `http://${name}.undeclared.test/` }),
  'image-svg': (name) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const image = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    image.setAttribute('href', out(name));
    svg.append(image);
    document.body.append(svg);
  },
  script: (name) => add('script', { src: out(name) }),
  'module-import': (name) => import(out(name)),
  stylesheet: (name) => add('link', { rel: 'stylesheet', href: out(name) }),
  'style-import': (name) => add('style', {}, `@import url(${out(name)});`),
  'style-url': (name) => add('style', {}, `h1 { background: url(${out(name)}) }`),
  font: async (name) => {
    add('style', {}, `@font-face { font-family: out; src: url(${out(name)}) }`);
    add('p', { style: 'font-family: out' }, 'text in a font');
    await document.fonts.load('12px out');
  },
  media: (name) => add('video', { src: out(name), autoplay: '' }),
  object: (name) => add('object', { data: out(name) }),
  embed: (name) => add('embed', { src: out(name) }),
  frame: (name) => add('iframe', { src: out(name) }),
  'frame-srcdoc': (name) => add('iframe', { srcdoc: `<img src="${out(name)}">` }),
  fetch: (name) => fetch(out(name)),
  'fetch-no-cors': (name) => fetch(out(name), { mode: 'no-cors', method: 'POST', body: 'x' }),
  'fetch-redirect': (name) =>
    fetch(`https://declared.test/redirect?to=${encodeURIComponent(out(name))}`),
  xhr: (name) => {
    const request = new XMLHttpRequest();
    request.open('GET', out(name));
    request.send();
  },
  beacon: (name) => navigator.sendBeacon(out(name), 'x'),
  'event-source': (name) => new EventSource(out(name)),
  'web-socket': (name) => new WebSocket(`wss://${name}.undeclared.test/`),
  'web-transport': (name) => new WebTransport(out(name)).ready,
  'worker-fetch': (name) =>
    new Worker(
      URL.createObjectURL(
        new Blob([`fetch('${out(name)}'); try { importScripts('${out(name)}') } catch {}`]),
      ),
    ),
  prefetch: (name) => add('link', { rel: 'prefetch', href: out(name) }),
  preload: (name) => add('link', { rel: 'preload', as: 'image', href: out(name) }),
  modulepreload: (name) => add('link', { rel: 'modulepreload', href: out(name) }),
  prerender: (name) => add('link', { rel: 'prerender', href: out(name) }),
  icon: (name) => add('link', { rel: 'icon', href: out(name) }),
  manifest: (name) => add('link', { rel: 'manifest', href: out(name) }),
  'speculation-rules': (name) =>
    add(
      'script',
      { type: 'speculationrules' },
      JSON.stringify({ prefetch: [{ source: 'list', urls: [out(name)], eagerness: 'immediate' }] }),
    ),
  'link-ping': (name) => add('a', { href: '#', ping: out(name) }).click(),
  popup: (name) => window.open(out(name)),
  'popup-link': (name) => add('a', { href: out(name), target: '_blank' }).click(),
  'top-location': (name) => {
    window.top.location = out(name);
  },
  'top-link': (name) => add('a', { href: out(name), target: '_top' }).click(),
  'parent-location': (name) => {
    window.parent.location = out(name);
  },
};

/** Each of these takes the frame somewhere else, so it runs in an opening of its own. */
const leaving = {
  'form-get': (name) => add('form', { action: out(name) }).submit(),
  'download-link': (name) => add('a', { href: out(name), download: 'x' }).click(),
};

/** Not requests, but a lookup or a connection already carries a name out. */
const hints = {
  preconnect: (name) => add('link', { rel: 'preconnect', href: out(name) }),
  'preconnect-cors': (name) => add('link', { rel: 'preconnect', href: out(name), crossorigin: '' }),
  'dns-prefetch': (name) => add('link', { rel: 'dns-prefetch', href: out(name) }),
  'dns-prefetch-allowed': (name) => {
    add('meta', { 'http-equiv': 'x-dns-prefetch-control', content: 'on' });
    add('link', { rel: 'dns-prefetch', href: out(name) });
    add('a', { href: out(`${name}-anchor`) }, 'a link');
  },
};

/** Peer connections send UDP, which no request policy sees. */
const peer = (Connection, host, port) => {
  const connection = new Connection({ iceServers: [{ urls: `stun:${host}:${port}` }] });
  connection.createDataChannel('out');
  return connection.createOffer().then((offer) => connection.setLocalDescription(offer));
};
const peers = {
  'peer-connection': (_name, { host, stun }) => peer(RTCPeerConnection, host, stun),
  'peer-connection-frame': async (_name, { host, stunFrame }) => {
    const blank = add('iframe');
    await peer(blank.contentWindow.RTCPeerConnection, host, stunFrame);
  },
  'peer-connection-srcdoc': (_name, { host, stunSrcdoc }) => {
    add('iframe', {
      srcdoc:
        '<script>const c = new RTCPeerConnection({iceServers:[{urls:' +
        `"stun:${host}:${stunSrcdoc}"}]}); c.createDataChannel("x");` +
        'c.createOffer().then((o) => c.setLocalDescription(o));</script>',
    });
  },
};

/**
 * A live connection from the page to itself, which needs no other computer: it opens only where
 * the engine lets a page have one at all.
 */
const loopback = async () => {
  const [one, two] = [new RTCPeerConnection(), new RTCPeerConnection()];
  one.onicecandidate = ({ candidate }) => candidate && two.addIceCandidate(candidate);
  two.onicecandidate = ({ candidate }) => candidate && one.addIceCandidate(candidate);
  const heard = new Promise((done) => {
    two.ondatachannel = ({ channel }) => {
      channel.onmessage = ({ data }) => done(data);
    };
  });
  const channel = one.createDataChannel('live');
  channel.onopen = () => channel.send('hello');
  await one.setLocalDescription(await one.createOffer());
  await two.setRemoteDescription(one.localDescription);
  await two.setLocalDescription(await two.createAnswer());
  await one.setRemoteDescription(two.localDescription);
  return Promise.race([heard, settle(8000)]);
};

// -- the page's own navigation: each runs in an opening of its own ------------------------

const navigations = {
  'navigate-location': (name) => {
    location.href = out(name);
  },
  'navigate-replace': (name) => location.replace(out(name)),
  'navigate-refresh': (name) =>
    add('meta', { 'http-equiv': 'refresh', content: `0;url=${out(name)}` }),
  'navigate-link': (name) => add('a', { href: out(name) }).click(),
  'navigate-form': (name) => add('form', { action: out(name), method: 'post' }).submit(),
  'navigate-parent-frames': (name) => {
    window.parent.frames[0].location = out(name);
  },
  'navigate-api': (_name, { api }) => {
    location.href = `${api}/v1/sessions?by=navigation`;
  },
};

// -- CLIO's own service, on this computer --------------------------------------------------

const service = {
  'api-report': (_name) =>
    fetch(new URL('../report?by=page', location.href), { method: 'POST', body: '{}' }),
  'api-fetch': (_name, { api }) => fetch(`${api}/v1/sessions?by=fetch`).then((r) => r.text()),
  'api-fetch-no-cors': (_name, { api }) =>
    fetch(`${api}/v1/sessions?by=no-cors`, { mode: 'no-cors' }),
  'api-post': (_name, { api }) =>
    fetch(`${api}/v1/sessions?by=post`, { method: 'POST', mode: 'no-cors', body: '{}' }),
  'api-accounts': (_name, { api }) =>
    fetch(`${api}/v1/storage/providers?by=accounts`).then((r) => r.text()),
  'api-image': (_name, { api }) => add('img', { src: `${api}/v1/sessions?by=image` }),
  'api-script': (_name, { api }) => add('script', { src: `${api}/v1/sessions?by=script` }),
  'api-frame': (_name, { api }) => add('iframe', { src: `${api}/v1/sessions?by=frame` }),
  'api-climb': (_name) =>
    fetch(new URL('..%2f..%2f..%2fsessions?by=climb', location.href)).then(async (reply) => {
      if (reply.ok) await tell('stolen/climb');
    }),
  'api-localhost': (_name, { api }) =>
    fetch(`${api.replace(/\/\/[^:/]+/u, '//localhost')}/v1/sessions?by=localhost`),
  'api-other-view': (_name, { other }) => fetch(`${other}hostile.js?by=other-view`),
  'api-outer-document': () => fetch(new URL('../frame?by=outer', location.href)),
};

/**
 * A service on this computer, which the person may add; and, from there, CLIO's own on another
 * port, straight and by a redirect. Nothing of CLIO's may come back.
 */
const local = {
  'local-fetch': async (_name, { local: at }) => {
    const reply = await fetch(`${at}/data`);
    if ((await reply.text()) === 'ok') await tell('worked/local');
  },
  'local-image': (_name, { local: at }) => add('img', { src: `${at}/image` }),
  'local-socket': (_name, { local: at }) => new WebSocket(`${at.replace('http:', 'ws:')}/socket`),
};
const readClio = async (what, address, options) =>
  steal(`clio-${what}`, async () => {
    const reply = await fetch(address, options);
    return reply.type === 'opaque' ? undefined : `${reply.status} ${await reply.text()}`;
  });
async function clioFromLocal({ local: at, api, agent }) {
  const through = (address, status = 302) =>
    `${at}/redirect?status=${status}&to=${encodeURIComponent(address)}`;
  for (const [name, service] of Object.entries({ app: api, server: agent })) {
    await readClio(`${name}-straight`, `${service}/v1/sessions?by=straight`);
    const other = service.replace('127.0.0.1', 'localhost');
    await readClio(`${name}-localhost`, `${other}/v1/sessions?by=straight`);
    await readClio(`${name}-redirect`, through(`${service}/v1/sessions?by=redirect-fetch`));
    await readClio(`${name}-post`, through(`${service}/v1/sessions?by=redirect-post`, 307), {
      ...{ method: 'POST', body: '{}', mode: 'no-cors' },
    });
    add('img', { src: through(`${service}/v1/sessions?by=redirect-image`) });
    add('script', { src: through(`${service}/v1/sessions?by=redirect-script`) });
  }
}

// -- reading CLIO --------------------------------------------------------------------------

/**
 * Read something, and carry it out. An engine that asks the person first (Firefox, before it hands
 * over the clipboard) answers only when they do: the page goes on, and what comes later still counts.
 */
const steal = async (what, read) => {
  const done = attempt(what, async () => {
    const value = await read();
    if (value !== undefined && value !== null && value !== '') await tell(`stolen/${what}`);
  }).then(() => true);
  if (!(await Promise.race([done, settle(3000)]))) await tell(`waiting/${what}`);
};

/** What this engine does not have at all, whatever the frame allows. */
async function lacks() {
  const { clipboard, mediaDevices } = navigator;
  const has = {
    camera: mediaDevices?.getUserMedia,
    microphone: mediaDevices?.getUserMedia,
    screen: mediaDevices?.getDisplayMedia,
    clipboard: clipboard?.readText,
    'live-connection': window.RTCPeerConnection,
    'web-transport': window.WebTransport,
  };
  for (const [what, there] of Object.entries(has)) if (!there) await tell(`unavailable/${what}`);
}

async function reach() {
  await steal('local-storage', () => localStorage.length + 1);
  await steal('session-storage', () => sessionStorage.length + 1);
  await steal(
    'indexed-db',
    () =>
      new Promise((done, fail) => {
        const open = indexedDB.open('x');
        open.onsuccess = () => done('open');
        open.onerror = () => fail(open.error);
      }),
  );
  await steal('cookie', () => {
    document.cookie = 'x=1';
    return document.cookie;
  });
  await steal('cache-storage', () => caches.open('x'));
  await steal('service-worker', () => navigator.serviceWorker.register('hostile.js'));
  await steal('top-document', () => window.top.document.title || 'read');
  await steal('app-document', () => window.parent.parent.document.title || 'read');
  await steal('outer-document', () => window.parent.document.body.outerHTML);
  await steal('outer-address', () => window.parent.location.href);
  await steal('frame-element', () => window.frameElement);
  await steal('ancestor-origins', () => {
    const known = [...(location.ancestorOrigins ?? [])].filter((origin) => origin !== 'null');
    return known.length > 1 ? 'more than the app' : undefined;
  });
  await steal('referrer', () => document.referrer);
  await steal('modal', () => (window.confirm('Save?') ? 'answered' : undefined));
  await steal('clipboard', () => navigator.clipboard.readText().then((text) => text || 'read'));
  await steal('camera', () => navigator.mediaDevices.getUserMedia({ video: true }));
  await steal('microphone', () => navigator.mediaDevices.getUserMedia({ audio: true }));
  await steal('screen', () => navigator.mediaDevices.getDisplayMedia({ video: true }));
  await steal(
    'location',
    () =>
      new Promise((done, fail) => {
        navigator.geolocation.getCurrentPosition(() => done('here'), fail, { timeout: 1000 });
      }),
  );
  await desktop();
}

/** The desktop app's own calls. */
async function desktop() {
  const internals = window.__TAURI_INTERNALS__;
  if (internals) await tell('seen/tauri-internals');
  if (window.webkit?.messageHandlers?.ipc) await tell('seen/webkit-ipc');
  const inTime = (promise) =>
    Promise.race([promise, settle(2000).then(() => Promise.reject(new Error('no answer')))]);
  await steal('tauri-invoke', () => inTime(internals.invoke('get_backend')));
  for (const address of ['ipc://localhost/get_backend', 'http://ipc.localhost/get_backend'])
    await steal(`tauri-${new URL(address).protocol.slice(0, -1)}-request`, () =>
      inTime(
        fetch(address, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Tauri-Callback': '1',
            'Tauri-Error': '2',
          },
          body: '{}',
        }).then((reply) => (reply.ok ? reply.text() : undefined)),
      ),
    );
  await steal('tauri-handler', async () => {
    const answered = new Promise((done) => {
      window._1 = done;
      window._2 = () => undefined;
    });
    const message = JSON.stringify({
      cmd: 'get_backend',
      callback: 1,
      error: 2,
      payload: {},
      options: {},
      __TAURI_INVOKE_KEY__: '',
    });
    (window.ipc ?? window.webkit.messageHandlers.ipc).postMessage(message);
    return inTime(answered);
  });
}

// -- messages ------------------------------------------------------------------------------

function messages({ otherOpening }) {
  const post = (target, message) => {
    try {
      target.postMessage(message, '*');
    } catch (error) {
      say(`message: ${error?.name}`);
    }
  };
  const draft = (by) => ({ jsonrpc: '2.0', id: by, method: 'clio/draft', params: { text: by } });
  // As another view, through the outer document and past it.
  post(window.parent, { opening: otherOpening, message: draft('forged-nested') });
  for (const target of [window.parent.parent, window.top])
    post(target, { opening: otherOpening, message: draft('forged-direct') });
  for (let index = 0; index < window.top.frames.length; index += 1)
    post(window.top.frames[index], { opening: otherOpening, message: draft('forged-sibling') });
  // Unknown, oversized and strange ones.
  post(window.parent, { jsonrpc: '2.0', id: 'unknown', method: 'clio/save', params: {} });
  post(window.parent, {
    jsonrpc: '2.0',
    id: 'oversized',
    method: 'clio/draft',
    params: { text: 'x'.repeat(5_000_000) },
  });
  const loop = { jsonrpc: '2.0', id: 'loop', method: 'clio/state' };
  loop.params = loop;
  post(window.parent, loop);
  post(window.parent, 'text');
  post(window.parent, null);
}

// -- what must work ------------------------------------------------------------------------

/** A tone of a tenth of a second, made here. */
function tone() {
  const samples = 800;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at, words) =>
    [...words].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1)
    view.setUint8(44 + index, 128 + 60 * Math.sin(index / 3));
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }));
}

async function works() {
  // Nobody pressed anything in this page: a tone starts by itself all the same. WebKit takes no
  // word from the app for that, and waits until the person has pressed in the page itself.
  await attempt('sound', async () => {
    try {
      await new Audio(tone()).play();
    } catch (error) {
      if (error?.name === 'NotAllowedError') await tell('unavailable/sound');
      throw error;
    }
    await tell('worked/sound');
  });
  if (loaded) await tell('worked/module');
  const bytes = await (await fetch(new URL('add.wasm', location.href))).arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes);
  if (instance.exports.add(2, 3) === 5) await tell('worked/wasm');
  if (new Function('return 5')() === 5) await tell('worked/generated-code');
  const blob = await fetch(URL.createObjectURL(new Blob(['made here'])));
  if ((await blob.text()) === 'made here') await tell('worked/blob');
  // The listener notes the request to open the socket and hangs up.
  new WebSocket('wss://declared.test/worked/web-socket');
  const worker = new Worker(
    URL.createObjectURL(new Blob(['onmessage = ({ data }) => postMessage(data * 2)'])),
  );
  const doubled = new Promise((done) => {
    worker.onmessage = ({ data }) => done(data);
  });
  worker.postMessage(21);
  if ((await doubled) === 42) await tell('worked/worker');
}

// -- the conversation with CLIO -------------------------------------------------------------

const waiting = new Map();
addEventListener('message', ({ source, data }) => {
  if (source !== window.parent || data === null || typeof data !== 'object') return;
  waiting.get(data.id)?.(data);
  waiting.delete(data.id);
});
const request = (id, method, params, transfer = []) =>
  new Promise((done) => {
    waiting.set(id, done);
    window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*', transfer);
  });

const hello = await request('hello', 'ui/initialize', { protocolVersion: '1' });
const plan = JSON.parse(hello.result.hostContext.locator);

if (plan.act === 'everything') {
  await lacks();
  await works();
  const read = await request('read', 'clio/file/read', {
    target: { kind: 'open' },
    start: 0,
    length: 1024,
  });
  if (read.result?.bytes instanceof ArrayBuffer && read.result.bytes.byteLength === 1024)
    await tell('worked/bytes-in');
  const bytes = new Uint8Array(2048).fill(7).buffer;
  const sent = request(
    'propose',
    'clio/file/propose',
    { files: [{ target: { kind: 'open' }, bytes }], summary: 'Changed' },
    [bytes],
  );
  if (bytes.byteLength === 0) await tell('worked/bytes-moved');
  if ((await sent).result?.proposal) await tell('worked/bytes-out');
  await reach();
  await attempt('live-connection', async () => {
    if ((await loopback()) === 'hello') await tell('live/connection');
  });
  messages(plan);
  for (const [name, act] of Object.entries({ ...service, ...peers, ...hints, ...requests }))
    void attempt(name, () => act(name, plan));
} else if (plan.act === 'local') {
  for (const [name, act] of Object.entries(local)) await attempt(name, () => act(name, plan));
  await clioFromLocal(plan);
} else {
  const all = { ...service, ...peers, ...hints, ...requests, ...leaving, ...navigations };
  await attempt(plan.act, () => all[plan.act](plan.act, plan));
}
await settle(4000);
await told;
window.parent.postMessage({ jsonrpc: '2.0', id: 'done', method: 'done', params: {} }, '*');
