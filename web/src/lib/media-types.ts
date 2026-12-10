import { t } from '@lingui/core/macro';
/**
 * What the client can tell about a media type.
 *
 * These questions are asked by every surface that decides how to render bytes
 * it was handed — the resource preview, a derivative preview — and they have to
 * be answered the same way in each, or the same file renders as text in one
 * place and as an unreadable blob in another.
 */

/**
 * `application/*` types whose bytes are text a person can read directly. The
 * `text/*` tree says so in its own name; these do not, so they are listed.
 */
const TEXT_APPLICATION_TYPES = new Set([
  'application/json',
  'application/xml',
  'application/javascript',
  'application/yaml',
  'application/x-yaml',
  // A Jupyter notebook is JSON.
  'application/x-ipynb+json',
  // LaTeX source, as Windows' registry and some servers name it.
  'application/x-tex',
  'application/x-latex',
]);

/** Strip parameters (e.g. `; charset=utf-8`) and lowercase a media type. */
export function normalizeMediaType(mediaType: string): string {
  return mediaType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
}

/** Whether an `application/*` media type carries readable text. */
export function isTextApplication(mediaType: string): boolean {
  const normalized = normalizeMediaType(mediaType);
  return (
    TEXT_APPLICATION_TYPES.has(normalized) ||
    normalized.endsWith('+json') ||
    normalized.endsWith('+xml')
  );
}

/** Whether these bytes can be rendered as text at all. */
export function isTextMediaType(mediaType: string): boolean {
  const normalized = normalizeMediaType(mediaType);
  return normalized.startsWith('text/') || isTextApplication(normalized);
}

/** Leading byte window inspected when sniffing unknown formats for plain text. */
export const TEXT_SNIFF_BYTES = 8192;

const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true });

/**
 * Decide text vs binary from a leading block of bytes: valid UTF-8 with no NUL
 * bytes, allowing up to 3 trailing incomplete UTF-8 bytes at a block cut
 * (matching the server's UTF-8 sniff).
 */
export function isUtf8TextBlock(bytes: Uint8Array): boolean {
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0) return false;
  }
  if (bytes.length === 0) return true;
  let end = bytes.length;
  // Trim trailing bytes only if they start a valid multi-byte UTF-8 sequence cut
  // short at the end of the block.
  const maxBack = Math.min(3, bytes.length);
  for (let back = 1; back <= maxBack; back += 1) {
    const pos = bytes.length - back;
    const lead = bytes[pos]!;
    if ((lead & 0xc0) === 0x80) continue;
    const expected =
      lead >= 0xc2 && lead <= 0xdf
        ? 2
        : lead >= 0xe0 && lead <= 0xef
          ? 3
          : lead >= 0xf0 && lead <= 0xf4
            ? 4
            : 0;
    if (expected > back) end = pos;
    break;
  }
  if (end === 0) return false;
  try {
    UTF8_STRICT.decode(end === bytes.length ? bytes : bytes.subarray(0, end));
    return true;
  } catch {
    return false;
  }
}

/** Readable file format for an output card; the original media type remains available in details. */
export function fileFormatLabel(name: string, mediaType: string): string {
  const extension = name.split('.').at(-1)?.toLowerCase();
  const labels: Record<string, string> = {
    md: 'Markdown',
    markdown: 'Markdown',
    mmd: 'Mermaid',
    mermaid: 'Mermaid',
    pdf: 'PDF',
    html: 'HTML',
    htm: 'HTML',
    tex: 'LaTeX',
    txt: t`Text`,
    docx: 'Word',
    xlsx: 'Excel',
    pptx: 'PowerPoint',
    ppt: 'PowerPoint',
    py: 'Python',
    sh: t`Shell script`,
    ps1: 'PowerShell',
    js: 'JavaScript',
    ts: 'TypeScript',
    ipynb: t`Notebook`,
    glb: 'GLB',
    gltf: 'glTF',
    obj: 'OBJ',
    stl: 'STL',
    ply: 'PLY',
    odt: t`Document`,
    ods: t`Spreadsheet`,
    odp: t`Presentation`,
    csv: 'CSV',
    tsv: 'TSV',
    json: 'JSON',
    yaml: 'YAML',
    yml: 'YAML',
    png: 'PNG',
    jpg: 'JPEG',
    jpeg: 'JPEG',
    svg: 'SVG',
    webp: 'WebP',
    gif: 'GIF',
    mp4: t`Video`,
    webm: t`Video`,
    mp3: t`Audio`,
    wav: t`Audio`,
    zip: 'ZIP',
  };
  return (extension && labels[extension]) || (isTextMediaType(mediaType) ? t`Text` : t`File`);
}
