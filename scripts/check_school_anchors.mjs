import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// CLIO School tutorials point at real elements through `data-tour` anchors
// (web/src/lib/school/anchors.ts). Checks every anchor used across tutorials
// and stages against TOUR_ANCHORS and non-test source placements, checks for
// dead anchors, and verifies every tutorial id referenced by catalog/triggers
// has a matching module.

const root = resolve(import.meta.dirname, '..');
const webSrc = resolve(root, 'web/src');
const ANCHORS = resolve(webSrc, 'lib/school/anchors.ts');
const CATALOG = resolve(webSrc, 'lib/school/catalog.ts');
const TUTORIALS_DIR = resolve(webSrc, 'lib/school/tutorials');
const SCHOOL_COMPONENTS_DIR = resolve(webSrc, 'components/clio/school');
const SOURCE = /\.[jt]sx?$/u;
const EXCLUDED = /(?:\.test\.|\.spec\.|[\\/]test(?:-fixtures)?[\\/])/u;

function sources(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return SOURCE.test(entry.name) && !EXCLUDED.test(path) ? [path] : [];
  });
}

function declaredAnchors() {
  const text = readFileSync(ANCHORS, 'utf8');
  const list = /TOUR_ANCHORS\s*=\s*\[([^\]]*)\]/u.exec(text)?.[1] ?? '';
  return [...list.matchAll(/'([a-z][a-z-]*)'/gu)].map((match) => match[1]);
}

function collectUsedAnchors() {
  const used = new Set();
  const files = [...sources(TUTORIALS_DIR), ...sources(SCHOOL_COMPONENTS_DIR)];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/anchor:\s*'([a-z][a-z-]*)'/gu)) used.add(match[1]);
    for (const match of text.matchAll(/\[data-tour="([a-z][a-z-]*)"\]/gu)) used.add(match[1]);
    for (const match of text.matchAll(/findTourAnchor\(\s*'([a-z][a-z-]*)'/gu)) used.add(match[1]);
    for (const match of text.matchAll(/useHostArea\(\s*'([a-z][a-z-]*)'/gu)) used.add(match[1]);
  }
  return [...used];
}

const declared = declaredAnchors();
const used = collectUsedAnchors();
const placements = new Map(declared.map((id) => [id, []]));
const PLACEMENT = [/tourAnchor\(\s*'([a-z][a-z-]*)'\s*\)/gu, /(?<!\[)data-tour="([a-z][a-z-\s]*)"/gu];

const allSrc = sources(webSrc);
for (const file of allSrc) {
  if (file === ANCHORS) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    for (const pattern of PLACEMENT) {
      for (const match of line.matchAll(pattern)) {
        for (const id of match[1].split(/\s+/u)) {
          placements.get(id)?.push(`${relative(root, file)}:${index + 1}`);
        }
      }
    }
  });
}

const problems = [];
for (const id of used) {
  if (!declared.includes(id)) {
    problems.push(`"${id}" is used by a tutorial or stage but missing from TOUR_ANCHORS`);
  }
}
for (const id of declared) {
  if (!used.includes(id)) {
    problems.push(`"${id}" is declared in TOUR_ANCHORS but unused by any tutorial or stage`);
  }
  const where = placements.get(id) ?? [];
  if (!where.length) {
    problems.push(`"${id}" is declared in TOUR_ANCHORS but no element carries it`);
  }
}

// Audit duplicate anchor placements: only anchors explicitly allowlisted as
// intentional responsive/cross-surface variants may appear more than once.
const ALLOWED_DUPLICATES = new Set([
  'workbench-lists', // desktop strip + mobile strip + top-right panel toggle
  'side-panel-area', // real app workbench slot + practice side panel stage
  'side-panel-tabs', // desktop workbench tab row + compact/mobile tab row
  'settings', // desktop sidebar button + mobile drawer button
  'workspace-navigation', // desktop sidebar + mobile drawer
  'model-picker', // conversation composer + settings providers
  'plugin-page', // PluginPageView (after open) + RelayStage launcher card (before open)
  'provider-add-server', // AddServerDialog form state vs post-add Done state (mutually exclusive)
]);
for (const [id, where] of placements) {
  if (where.length > 1 && !ALLOWED_DUPLICATES.has(id)) {
    problems.push(
      `Anchor "${id}" is placed ${where.length} times (${where.join(', ')}). Deduplicate or add to ALLOWED_DUPLICATES with justification.`,
    );
  }
}

// Verify every practice stage marks itself with data-practice-stage so
// findTourAnchor prefers the active practice surface over real-app duplicates.
for (const stageFile of [
  resolve(SCHOOL_COMPONENTS_DIR, 'practice-window.tsx'),
  resolve(SCHOOL_COMPONENTS_DIR, 'stages/side-panel-stage.tsx'),
  resolve(SCHOOL_COMPONENTS_DIR, 'stages/conversation-stage.tsx'),
]) {
  if (existsSync(stageFile)) {
    const text = readFileSync(stageFile, 'utf8');
    if (!text.includes('data-practice-stage')) {
      problems.push(`${relative(root, stageFile)} must carry data-practice-stage for anchor isolation`);
    }
  }
}

// Verify tutorial IDs in catalog.ts and triggers/starts map to tutorial files.
if (existsSync(CATALOG)) {
  const catalogText = readFileSync(CATALOG, 'utf8');
  const catalogIds = [...catalogText.matchAll(/id:\s*'([a-z][a-z-]*)'/gu)].map((m) => m[1]);
  for (const id of catalogIds) {
    const file = join(TUTORIALS_DIR, `${id}.ts`);
    if (!existsSync(file)) {
      problems.push(`Catalog tutorial "${id}" is missing module ${relative(root, file)}`);
    }
  }
  const idSet = new Set(catalogIds);
  const triggerPatterns = [
    /useSchoolTrigger\(\s*'([a-z][a-z-]*)'/gu,
    /\.intercept\(\s*'([a-z][a-z-]*)'/gu,
    /\.start\(\s*'([a-z][a-z-]*)'/gu,
  ];
  for (const file of allSrc) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of triggerPatterns) {
      for (const match of text.matchAll(pattern)) {
        if (!idSet.has(match[1])) {
          problems.push(
            `${relative(root, file)} references unknown tutorial "${match[1]}" (not in catalog.ts)`,
          );
        }
      }
    }
  }
}

console.log('CLIO School anchors:');
for (const [id, where] of placements) {
  console.log(`  ${id.padEnd(26)} ${where.length ? where.join(', ') : 'NOT PLACED'}`);
}

if (problems.length) {
  console.error(`\nSchool anchor check failed:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  process.exit(1);
}
