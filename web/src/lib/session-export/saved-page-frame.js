// The first script of the frame a saved page runs in (saved-page.ts). It waits for the page's
// files, gives each a blob: address, and then builds the page's document. A page finds its files
// by address: relative to itself, to `import.meta.url`, or in a worker it starts. Each of those
// comes to an address under ADDRESS, which is looked up here; there is no network to ask.
(() => {
  /** Runs here and, as text, at the start of each worker the page makes. */
  const serve = (scope, files, address, page) => {
    const known = new Map(files);
    /** The file's blob: address; `null` for one that was not saved, nothing for another's. */
    const local = (asked) => {
      if (!URL.canParse(asked, page)) return undefined;
      const { href } = new URL(asked, page);
      return href.startsWith(address) ? (known.get(href.split(/[?#]/u)[0]) ?? null) : undefined;
    };
    const { fetch, importScripts } = scope;
    scope.fetch = async (input, init) => {
      const found = local(input instanceof Request ? input.url : input);
      if (found === null) return new Response('', { status: 404, statusText: 'Not saved' });
      return fetch.call(scope, found ?? input, init);
    };
    if (importScripts)
      scope.importScripts = (...asked) =>
        importScripts.apply(
          scope,
          asked.map((one) => local(one) ?? one),
        );
    const { open } = XMLHttpRequest.prototype;
    XMLHttpRequest.prototype.open = function (method, asked, ...rest) {
      return open.call(this, method, local(asked) ?? asked, ...rest);
    };
    return local;
  };

  const { nonce } = document.currentScript;

  const show = ({ address, page: pageAddress, html, files, map }) => {
    const { createObjectURL } = URL;
    const urls = files.map(({ path, type, bytes }) => [
      address + path,
      createObjectURL(new Blob([bytes], { type })),
    ]);
    const local = serve(window, urls, address, pageAddress);

    // The export's policy cannot hold a live connection to nowhere in every browser, so a page
    // that opens one hears that it cannot. This is a word to the page, and no barrier.
    window.RTCPeerConnection = class {
      constructor() {
        throw new DOMException('A saved copy opens no live connection.', 'NotAllowedError');
      }
    };

    // A worker starts from a blob: the page's own script, after the same look-up.
    const blobs = new Map();
    URL.createObjectURL = (blob) => {
      const url = createObjectURL(blob);
      if (blob instanceof Blob) blobs.set(url, blob);
      return url;
    };
    const { revokeObjectURL } = URL;
    URL.revokeObjectURL = (url) => {
      blobs.delete(url);
      revokeObjectURL(url);
    };
    const lookUp = `(${serve})(self,${[urls, address, pageAddress].map((one) => JSON.stringify(one))});\n`;
    window.Worker = class extends Worker {
      constructor(script, options) {
        const blob = blobs.get(String(script).split('#')[0]);
        super(
          blob
            ? createObjectURL(new Blob([lookUp, blob], { type: 'text/javascript' }))
            : (local(script) ?? script),
          options,
        );
      }
    };
    for (const [{ prototype }, name] of [
      [HTMLImageElement, 'src'],
      [HTMLMediaElement, 'src'],
      [HTMLSourceElement, 'src'],
    ]) {
      const own = Object.getOwnPropertyDescriptor(prototype, name);
      Object.defineProperty(prototype, name, {
        ...own,
        set(asked) {
          own.set.call(this, local(asked) ?? asked);
        },
      });
    }

    const page = new DOMParser().parseFromString(html, 'text/html');
    for (const element of page.querySelectorAll('[src]:not(script)'))
      element.setAttribute('src', local(element.getAttribute('src')) ?? element.src);
    const scripts = [...page.scripts];
    for (const script of scripts) script.remove();
    for (const { name, value } of page.documentElement.attributes)
      document.documentElement.setAttribute(name, value);
    const base = document.createElement('base');
    base.href = pageAddress;
    const imports = document.createElement('script');
    imports.type = 'importmap';
    imports.nonce = nonce;
    imports.textContent = JSON.stringify({
      imports: Object.fromEntries(urls.filter(([url]) => map.includes(url))),
    });
    document.head.replaceChildren(base, imports, ...page.head.childNodes);
    document.body.replaceWith(page.body);
    for (const script of scripts) {
      const copy = document.createElement('script');
      copy.type = script.type;
      copy.async = false;
      copy.src = local(script.getAttribute('src')) ?? script.src;
      document.body.append(copy);
    }
  };

  addEventListener('message', function begin({ source, data }) {
    if (source !== parent || !data?.savedPage) return;
    removeEventListener('message', begin);
    show(data.savedPage);
  });
  parent.postMessage({ savedPage: 'waiting' }, '*');
})();
