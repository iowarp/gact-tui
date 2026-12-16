import type { BundledLanguage, LanguageRegistration } from 'shiki';

type LanguageModule = { default: LanguageRegistration | LanguageRegistration[] };

const BUNDLED_LOADERS = {
  c: () => import('shiki/langs/c.mjs'),
  cmake: () => import('shiki/langs/cmake.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  dockerfile: () => import('shiki/langs/dockerfile.mjs'),
  'fortran-free-form': () => import('shiki/langs/fortran-free-form.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  hcl: () => import('shiki/langs/hcl.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  julia: () => import('shiki/langs/julia.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  latex: () => import('shiki/langs/latex.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  matlab: () => import('shiki/langs/matlab.mjs'),
  mermaid: () => import('shiki/langs/mermaid.mjs'),
  nix: () => import('shiki/langs/nix.mjs'),
  perl: () => import('shiki/langs/perl.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  proto: () => import('shiki/langs/proto.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  r: () => import('shiki/langs/r.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scala: () => import('shiki/langs/scala.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  zig: () => import('shiki/langs/zig.mjs'),
} satisfies Partial<Record<BundledLanguage, () => Promise<LanguageModule>>>;

const CUSTOM_LANGUAGES = {
  openqasm: () => import('./grammars/openqasm').then((module) => module.default),
} satisfies Record<string, () => Promise<LanguageRegistration>>;

export type CustomLanguage = keyof typeof CUSTOM_LANGUAGES;
export type CodeLanguage = BundledLanguage | CustomLanguage;

const ALIASES: Record<string, CodeLanguage> = {
  bash: 'shellscript', 'c++': 'cpp', cc: 'cpp', cfg: 'ini', cjs: 'javascript', cs: 'csharp',
  cts: 'typescript', cxx: 'cpp', docker: 'dockerfile', f90: 'fortran-free-form',
  f95: 'fortran-free-form', fortran: 'fortran-free-form', h: 'c', hpp: 'cpp', jl: 'julia',
  js: 'javascript', kt: 'kotlin', makefile: 'make', md: 'markdown', mjs: 'javascript',
  mts: 'typescript', openqasm2: 'openqasm', openqasm3: 'openqasm', patch: 'diff',
  ps1: 'powershell', pwsh: 'powershell', py: 'python', pyi: 'python', qasm: 'openqasm',
  qasm2: 'openqasm', qasm3: 'openqasm', rb: 'ruby', rs: 'rust', sh: 'shellscript',
  shell: 'shellscript', tex: 'latex', ts: 'typescript', yml: 'yaml', zsh: 'shellscript',
};

const SUPPORTED: readonly CodeLanguage[] = [
  ...(Object.keys(BUNDLED_LOADERS) as CodeLanguage[]),
  ...(Object.keys(CUSTOM_LANGUAGES) as CustomLanguage[]),
  ...(Object.keys(ALIASES) as CodeLanguage[]),
];

export const supportedCodeLanguages = (): readonly CodeLanguage[] => SUPPORTED;

export async function loadLanguageGrammar(
  language: CodeLanguage,
): Promise<LanguageRegistration | LanguageRegistration[] | undefined> {
  if (language in CUSTOM_LANGUAGES) return CUSTOM_LANGUAGES[language as CustomLanguage]();
  const loader = BUNDLED_LOADERS[language as keyof typeof BUNDLED_LOADERS];
  return loader ? (await loader()).default : undefined;
}

/** Resolve a fence name, alias (`py`, `sh`, `qasm`), or extension to its canonical language id. */
export function resolveCodeLanguage(name: string | undefined): CodeLanguage | undefined {
  const key = name?.trim().toLowerCase();
  if (!key) return undefined;
  return (
    ALIASES[key] ??
    (key in BUNDLED_LOADERS || key in CUSTOM_LANGUAGES ? (key as CodeLanguage) : undefined)
  );
}

/** Use one language contract for transcript previews and full file views. */
export function languageForPath(path: string): CodeLanguage {
  const name = path.split(/[\\/]+/u).at(-1)?.toLowerCase() ?? '';
  if (name === 'dockerfile' || name === 'makefile') return resolveCodeLanguage(name)!;
  return resolveCodeLanguage(name.split('.').at(-1)) ?? ('text' as CodeLanguage);
}
