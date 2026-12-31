// Fails when a word that only the code uses is shown to a person on the surfaces that tell
// them what a plugin does and ask them about it.
//
// People read "behavior", "plugin", "tool" and "connection" there. The words of WORDS stay in
// Technical details, in identifiers and in comments. Copy is read from the syntax tree: every
// translation macro (`t`, `plural`, `<Trans>`) and all JSX text of FILES.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { insideTranslation, literalText } from './check_unlocalized_copy.mjs';

const WORDS =
  /\b(?:hooks?|payloads?|capabilit(?:y|ies)|MCP|A2UI|manifests?|matchers?|fail[ -]closed)\b/iu;

const FILES = [
  'web/src/components/clio/plugin-approvals.tsx',
  'web/src/components/clio/plugin-code-view.tsx',
  'web/src/components/clio/plugin-view/host-question.ts',
  'web/src/components/clio/plugin-view/view-asks.tsx',
  'web/src/components/clio/session-settings-trust.tsx',
  'web/src/components/clio/unattended-trust-menu.tsx',
  'web/src/components/clio/unattended-trust-options.ts',
  'web/src/lib/plugin-card-text.ts',
  'web/src/lib/plugin-question.ts',
  'web/src/components/clio/agent-plugin-tree.tsx',
  'web/src/components/clio/answer-hook-notice.tsx',
  'web/src/components/clio/behavior-question-card.tsx',
  'web/src/components/clio/conversation-harness-injection.tsx',
  'web/src/components/clio/installed-plugin-card.tsx',
  'web/src/components/clio/marketplace-manager.tsx',
  'web/src/components/clio/permission-request-text.ts',
  'web/src/components/clio/permission-response.tsx',
  'web/src/components/clio/plugin-card.tsx',
  'web/src/components/clio/plugin-explorer.tsx',
  'web/src/components/clio/plugin-question-card.tsx',
  'web/src/components/clio/plugin-review-dialog.tsx',
  'web/src/components/clio/plugin-sign-ins.tsx',
  'web/src/components/clio/plugin-update-notice.tsx',
  'web/src/components/clio/settings-plugins.tsx',
  'web/src/components/clio/behavior-mode-chip.tsx',
  'web/src/components/clio/behavior-modes.tsx',
  'web/src/components/clio/behavior-notice.tsx',
  'web/src/components/clio/my-plugin-library.tsx',
  'web/src/components/clio/my-plugin-pane.tsx',
  'web/src/components/clio/my-plugin-start-dialog.tsx',
  'web/src/components/clio/my-plugins.tsx',
  'web/src/components/clio/plugin-activity.tsx',
  'web/src/components/clio/plugin-settings-form.tsx',
  'web/src/components/clio/session-settings-behaviors.tsx',
  'web/src/components/clio/turn-timeline.tsx',
  'web/src/components/clio/extension-library.tsx',
  'web/src/components/clio/extension-library-list.tsx',
  'web/src/components/clio/settings-tools-tabs.tsx',
  'web/src/lib/behavior-activity.ts',
  'web/src/lib/behavior-modes.ts',
  'web/src/lib/behavior-refusal.ts',
  'web/src/lib/extension-library-entries.ts',
  'web/src/lib/my-plugins.ts',
];

/** The words of one file that a person would read, each with its line. */
function findWords(source, fileName) {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const check = (node, text) => {
    if (!WORDS.test(text)) return;
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    found.push({ line, text: text.trim().replace(/\s+/gu, ' ').slice(0, 100) });
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) check(node, node.text);
    else if (
      (ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateExpression(node)) &&
      insideTranslation(node)
    )
      check(node, literalText(node));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const failures = [];
for (const file of FILES) {
  const path = join(root, file);
  if (!existsSync(path)) {
    failures.push(`${file}: not there any more. Take it out of FILES, or name the file it became.`);
    continue;
  }
  for (const { line, text } of findWords(readFileSync(path, 'utf8'), path)) {
    failures.push(`${file}:${line}: ${text}`);
  }
}
if (failures.length) {
  console.error(failures.join('\n'));
  console.error(
    '\ncheck_plugin_words: say behavior, plugin, tool or connection; the other words belong in Technical details.',
  );
  process.exit(1);
}
console.log(`Plugin words check passed: ${FILES.length} files.`);
