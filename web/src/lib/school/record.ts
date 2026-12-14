import type { SchoolRecord, TutorialId, TutorialStatus } from './types';

/**
 * Per-device state for CLIO School (`clio.school.v1`).
 *
 * Kept free of Lingui imports because `install-snapshot.ts` imports
 * `snapshotPriorInstall` before i18n initializes.
 */
export const SCHOOL_STATE_KEY = 'clio.school.v1';
export const LEGACY_TOUR_KEY = 'clio.onboarding.v1';
const SCHOOL_RECORD_EVENT = 'clio:school-record-changed';

let priorAppData: boolean | undefined;

function safeStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Call once at boot, before anything writes storage.
 * Detects whether any prior app data existed (including `clio.onboarding.v1`)
 * and removes `clio.onboarding.v1` once so updating users resolve as `existing`
 * with an empty School tutorial record.
 */
export function snapshotPriorInstall(storage: Storage | undefined = safeStorage()): void {
  if (!storage) return;
  try {
    let found = false;
    let hasLegacy = false;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && key !== SCHOOL_STATE_KEY) {
        found = true;
        if (key === LEGACY_TOUR_KEY) hasLegacy = true;
      }
    }
    priorAppData = found;
    if (hasLegacy) {
      storage.removeItem(LEGACY_TOUR_KEY);
    }
  } catch {
    priorAppData = undefined;
  }
}

export function defaultSchoolRecord(install: 'new' | 'existing' = 'existing'): SchoolRecord {
  return {
    install,
    autoStart: true,
    tutorials: {},
  };
}

const VALID_IDS = new Set<string>([
  'basics',
  'side-panel',
  'providers',
  'marketplace',
  'relay',
  'remote-deploy',
]);

export function readSchoolRecord(
  storage: Storage | undefined = safeStorage(),
): SchoolRecord | undefined {
  try {
    const raw = storage?.getItem(SCHOOL_STATE_KEY);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object') return undefined;
    const rec = value as Partial<SchoolRecord>;
    if (rec.install !== 'new' && rec.install !== 'existing') return undefined;
    const tutorials: SchoolRecord['tutorials'] = {};
    if (rec.tutorials && typeof rec.tutorials === 'object') {
      for (const [id, entry] of Object.entries(rec.tutorials)) {
        if (!VALID_IDS.has(id) || !entry || typeof entry !== 'object') continue;
        const status = (entry as { status?: unknown }).status;
        const at = (entry as { at?: unknown }).at;
        if ((status === 'completed' || status === 'dismissed') && typeof at === 'string') {
          tutorials[id as TutorialId] = { status, at };
        }
      }
    }
    return {
      install: rec.install,
      autoStart: typeof rec.autoStart === 'boolean' ? rec.autoStart : true,
      tutorials,
    };
  } catch {
    return undefined;
  }
}

export function writeSchoolRecord(
  record: SchoolRecord,
  storage: Storage | undefined = safeStorage(),
): void {
  try {
    storage?.setItem(SCHOOL_STATE_KEY, JSON.stringify(record));
    window.dispatchEvent(new Event(SCHOOL_RECORD_EVENT));
  } catch {
    // Storage unavailable; never auto-start in that case.
  }
}

export function ensureSchoolRecord(storage: Storage | undefined = safeStorage()): SchoolRecord {
  const existing = readSchoolRecord(storage);
  if (existing) return existing;
  const install = priorAppData === false ? 'new' : 'existing';
  const next = defaultSchoolRecord(install);
  if (priorAppData !== undefined) writeSchoolRecord(next, storage);
  return next;
}

export function recordTutorialOutcome(
  id: TutorialId,
  status: TutorialStatus,
  storage: Storage | undefined = safeStorage(),
): SchoolRecord {
  const base = ensureSchoolRecord(storage);
  const next: SchoolRecord = {
    ...base,
    tutorials: {
      ...base.tutorials,
      [id]: { status, at: new Date().toISOString() },
    },
  };
  writeSchoolRecord(next, storage);
  return next;
}

export function updateSchoolAutoStart(
  autoStart: boolean,
  storage: Storage | undefined = safeStorage(),
): SchoolRecord {
  const base = ensureSchoolRecord(storage);
  const next: SchoolRecord = { ...base, autoStart };
  writeSchoolRecord(next, storage);
  return next;
}

export function markExistingInstall(storage: Storage | undefined = safeStorage()): SchoolRecord {
  const base = ensureSchoolRecord(storage);
  const next: SchoolRecord = { ...base, install: 'existing' };
  writeSchoolRecord(next, storage);
  return next;
}

export function subscribeSchoolRecord(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SCHOOL_STATE_KEY) onChange();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(SCHOOL_RECORD_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(SCHOOL_RECORD_EVENT, onChange);
  };
}

export type FirstRunStep = 'never' | 'check-service';

export function firstRunStep(
  record: SchoolRecord | undefined,
  prior: boolean | undefined = priorAppData,
  storage: Storage | undefined = safeStorage(),
): FirstRunStep {
  if (record)
    return record.autoStart && record.install === 'new' && !record.tutorials.basics
      ? 'check-service'
      : 'never';
  if (prior !== false) {
    if (prior === true) writeSchoolRecord(defaultSchoolRecord('existing'), storage);
    return 'never';
  }
  writeSchoolRecord(defaultSchoolRecord('new'), storage);
  return 'check-service';
}

export function isTriggerDue(
  record: SchoolRecord,
  id: TutorialId,
  desktopAvailable: boolean,
  requires?: 'desktop',
): boolean {
  if (requires === 'desktop' && !desktopAvailable) return false;
  // Never auto-offer first-run tips on an established installation.
  if (record.install !== 'new') return false;
  // Skipping the basics tour declines the guided introduction as a whole, so
  // the feature walkthroughs never offer themselves afterwards.
  if (id !== 'basics' && record.tutorials.basics?.status === 'dismissed') return false;
  return record.autoStart && !record.tutorials[id];
}
