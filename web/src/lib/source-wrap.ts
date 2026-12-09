const WRAP_STORAGE_KEY = 'clio.viewer-wrap-by-type.v1';

function fileExtension(name: string): string {
  const base = name.split(/[\\/]/u).pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

/**
 * Line wrap is enabled by default for every text, code, and LaTeX view.
 * Users can toggle wrapping in the toolbar and the choice is remembered per file type.
 */
export function defaultSourceWrap(): boolean {
  return true;
}

/** Stable preference key per file type (extension, or "text" when extensionless). */
export function sourceWrapTypeKey(name: string): string {
  const ext = fileExtension(name);
  return ext || 'text';
}

function readWrapMap(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(WRAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function readRememberedWrap(typeKey: string): boolean | undefined {
  const map = readWrapMap();
  return typeof map[typeKey] === 'boolean' ? map[typeKey] : undefined;
}

export function writeRememberedWrap(typeKey: string, wrap: boolean): void {
  try {
    const map = readWrapMap();
    map[typeKey] = wrap;
    window.localStorage.setItem(WRAP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}
