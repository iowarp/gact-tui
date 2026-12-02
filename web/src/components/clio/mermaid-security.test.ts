import { describe, expect, it } from 'vitest';
import { parseDiagramSource } from './mermaid-security';
import { workspaceFolderPath } from '@/lib/workspace-folder-reference';

describe('guarded diagram folder links', () => {
  it.each([
    ['reports%23draft', 'reports#draft'],
    ['survey%3F', 'survey?'],
  ])('decodes a literal filename in %s', (encoded, path) => {
    expect(workspaceFolderPath(`workspace-folder:${encoded}`)).toBe(path);
  });
  it('extracts explicit targets and strips navigation before rendering', () => {
    expect(
      parseDiagramSource(
        'flowchart LR\n raw[Input] --> report[Report]\n click raw "workspace-folder:raw%20data" "Open input data"',
      ),
    ).toEqual({
      source: 'flowchart LR\n raw[Input] --> report[Report]',
      folders: [{ id: 'raw', label: 'Open input data', path: 'raw data' }],
    });
  });
  it.each([
    '/etc',
    'C:/Users',
    '..',
    'reports/../private',
    '%2e%2e/secrets',
    '%2fetc',
    '%5c%5cserver/share',
    '%00',
    '%GG',
    '%ff',
    'https://example.org',
    'reports?x=1',
  ])('does not grant access through %s', (path) => {
    expect(workspaceFolderPath(`workspace-folder:${path}`)).toBeUndefined();
    expect(() =>
      parseDiagramSource(`flowchart LR\n A-->B\n click A "workspace-folder:${path}"`),
    ).toThrow();
  });
  it.each([
    'click A callback',
    'click A "https://example.org"',
    'click A javascript:alert(1)',
    'A-->B; click A callback',
    '%%{init: {}}%%',
    '<script>run()</script>',
  ])('rejects executable source: %s', (directive) => {
    expect(() => parseDiagramSource(`flowchart LR\n ${directive}`)).toThrow();
  });
  it('does not confuse ordinary click text with a handler', () => {
    expect(() =>
      parseDiagramSource('flowchart LR\n A[Click to inspect] --> B[Continue]'),
    ).not.toThrow();
  });
  it('permits left-facing arrows without permitting HTML', () => {
    expect(() => parseDiagramSource('flowchart LR\n A <--> B')).not.toThrow();
  });
  it('rejects ambiguous folder routing for one node', () => {
    expect(() =>
      parseDiagramSource(
        'flowchart LR\n A-->B\n click A "workspace-folder:one"\n click A "workspace-folder:two"',
      ),
    ).toThrow('repeats');
  });
});

describe('sanitizeMermaidSvg', () => {
  it('drops animations, external CSS and handlers, and keeps the drawing styles', async () => {
    const { sanitizeMermaidSvg } = await import('./mermaid-security');
    const svg = sanitizeMermaidSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" id="d"><style>#d .n{fill:red;marker-end:url(#arrow)}</style>' +
        '<style>@import "https://evil.example/x.css";</style>' +
        '<a><set attributeName="href" to="javascript:alert(1)"/><text>x</text></a>' +
        '<rect style="background:url(https://evil.example/p)" onclick="alert(1)"/></svg>',
    );
    const text = new XMLSerializer().serializeToString(svg);
    expect(text).toMatch(/url\("?#arrow"?\)/u);
    expect(text).not.toMatch(/@import|<set|javascript:|evil\.example|onclick/u);
  });

  it('keeps only stylesheet rules scoped to the drawing', async () => {
    const { sanitizeMermaidSvg } = await import('./mermaid-security');
    const svg = sanitizeMermaidSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" id="m1"><style>' +
        '#m1{font-family:Inter;}#m1 .node rect{fill:#eee;}#m1 .c>*{stroke:red;}' +
        '#m1 .a, body{color:red;}' + // one unscoped selector drops the rule
        'body{display:none;}' +
        '#m1 ~ div{display:none;}#m1+div{display:none;}' +
        '#m1x .n{fill:blue;}' +
        '@font-face{font-family:x;src:local(x);}' +
        '@keyframes dash{to{stroke-dashoffset:0;}}@keyframes enter{to{opacity:0;}}' +
        '@media (prefers-reduced-motion: reduce){#m1 .edge{animation:none;}body{opacity:0;}}' +
        '</style><text>x</text></svg>',
    );
    const css = svg.querySelector('style')?.textContent ?? '';
    expect(css).toContain('#m1 .node rect');
    expect(css).toMatch(/#m1 \.c\s*>\s*\*/u);
    expect(css).toContain('@keyframes dash');
    expect(css).toContain('#m1 .edge');
    expect(css).not.toMatch(/body|~|\+|#m1x|@font-face|enter/u);
  });

  it('drops a stylesheet that loads through CSS escapes or image-set()', async () => {
    const { sanitizeMermaidSvg } = await import('./mermaid-security');
    for (const rule of [
      '#m1 .n{background:u\\72l(https://evil.example/p);}',
      '#m1 .n{background-image:image-set("https://evil.example/p" 1x);}',
    ]) {
      const svg = sanitizeMermaidSvg(
        `<svg xmlns="http://www.w3.org/2000/svg" id="m1"><style>${rule}</style><text>x</text></svg>`,
      );
      expect(new XMLSerializer().serializeToString(svg)).not.toContain('evil.example');
    }
  });

  it('rejects markup that closes the SVG from inside its stylesheet', async () => {
    const { sanitizeMermaidSvg } = await import('./mermaid-security');
    // The shape of Mermaid's output after a decoded `</style></svg>` in theme CSS.
    expect(() =>
      sanitizeMermaidSvg(
        '<svg xmlns="http://www.w3.org/2000/svg" id="m1"><style>#m1 .m1{content:"</style></svg>' +
          '<style>body{opacity:0}</style><form action="http://127.0.0.1:9/x"><input name="p"></form>',
      ),
    ).toThrow('invalid SVG');
  });
});
