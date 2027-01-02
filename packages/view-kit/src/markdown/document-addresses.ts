import type { Pluggable } from 'unified';
import { defaultRehypePlugins } from 'streamdown';

/** What a picture's address starts with while it goes through the sanitizer. */
export const DOCUMENT_PICTURE_PATH = '/__clio_document_picture__/';

interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

/** A name beside the document, and not an address of its own or one CLIO made. */
const besideDocument = (address: string) => !/^(?:[a-z][a-z\d+.-]*:|#|\/\/|\/__clio_)/iu.test(address);

/**
 * A document names files beside it, which mean nothing where it is shown. A picture keeps its
 * address in an encoded form, for the component that shows it (`documentPictureAddress`). A link
 * to such a file is left as its words: what opens it is the app's, and made before this.
 */
function rehypeDocumentAddresses() {
  return (tree: Node) => {
    const visit = (node: Node) => {
      const { src, href } = node.properties ?? {};
      if (node.tagName === 'img' && typeof src === 'string' && src) {
        if (besideDocument(src) || src.startsWith('data:image/'))
          node.properties = { ...node.properties, src: DOCUMENT_PICTURE_PATH + encodeURIComponent(src) };
      } else if (node.tagName === 'a' && typeof href === 'string' && besideDocument(href)) {
        node.tagName = 'span';
        node.properties = {};
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}

const { raw, ...checks } = defaultRehypePlugins;

/** Streamdown's own plugins, with the document's addresses read before the sanitizer. */
export const documentRehypePlugins: Pluggable[] = [
  raw,
  rehypeDocumentAddresses,
  ...Object.values(checks),
];

/** What the document wrote for a picture beside it; `undefined`: an address of its own. */
export function documentPictureAddress(src: unknown): string | undefined {
  if (typeof src !== 'string' || !src.startsWith(DOCUMENT_PICTURE_PATH)) return undefined;
  try {
    return decodeURIComponent(src.slice(DOCUMENT_PICTURE_PATH.length));
  } catch {
    return undefined;
  }
}
