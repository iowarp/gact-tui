import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';
import { scopeLabel } from '@/components/clio/settings-prompt-scope';
import { formatList } from '@clio/view-kit/react/locale-format';

/*
 * A /v1/health row's `config_source` is a diagnostic code ("runtime:browser",
 * "env:CLIO_LM_MODEL, default:codex", a file path or a config key). People read
 * where the fact comes from in words; the code itself stays in Technical details.
 */

const RUNTIME_CHECKS: Record<string, () => string> = {
  browser: () => t`Browser setup`,
  document_install: () => t`Document tools setup`,
  process_census: () => t`Process check`,
  process_tree: () => t`Process check`,
  fence_ssh: () => t`Remote access check`,
  'filesystem-size': () => t`Disk space check`,
  'filesystem-allocation': () => t`Disk space check`,
  sandbox: () => t`Protected execution check`,
  sandbox_conformance: () => t`Protected execution check`,
};

const NAMED_SOURCES: Record<string, () => string> = {
  handshake: () => t`Connection check`,
  'session:model-selection': () => t`Conversation model choice`,
  'plugin store (default marketplace)': () => t`Default marketplace`,
  'plugins+mcp.yaml': () => t`Plugin and tool settings`,
  'clio-core markers (clio-agent migrate)': () => t`Memory store upgrades`,
  'in-process:agent_construct': () => t`Agent startup check`,
  'in-process:boot-collection': () => t`Agent startup check`,
  'current FastAPI app state': () => t`Checked while ${ph({ agent: vocab.agent })} runs`,
  'host PATH': () => t`Programs installed on this computer`,
  // The built-in compaction prompt's scope.
  core: () => t`Built-in default`,
  builtin: () => t`Built-in default`,
};

const MEMORY_SERVICE_SOURCES = new Set([
  'clio-core config',
  'clio-core pool log',
  'clio-core store (segment-list records)',
  'cte.yaml',
  'daemon_record',
]);

const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const looksLikeFile = (value: string) =>
  /[\\/]/.test(value) || /\.(ya?ml|json|toml|ini|cfg)$/i.test(value);

function sourcePartLabel(part: string): string {
  const named = NAMED_SOURCES[part];
  if (named) return named();
  if (MEMORY_SERVICE_SOURCES.has(part)) return t`Memory service settings`;
  if (part.startsWith('env:')) return t`Environment variables`;
  if (part === 'default' || /^(generator-)?default:/.test(part)) return t`Built-in default`;
  if (part.startsWith('runtime:')) {
    const check = part.slice('runtime:'.length);
    if (check.startsWith('clio_core_')) return t`Memory service check`;
    return RUNTIME_CHECKS[check]?.() ?? t`Checked while ${ph({ agent: vocab.agent })} runs`;
  }
  if (part === 'in-process' || part.startsWith('in-process:'))
    return t`Checked while ${ph({ agent: vocab.agent })} runs`;
  if (part.startsWith('file:')) {
    return t`Settings file ${ph({ name: fileName(part.slice('file:'.length)) })}`;
  }
  if (/^(arc|cte)\./.test(part)) return t`Memory service settings`;
  if (part.startsWith('pip:')) return t`Installed package`;
  if (['global', 'workspace', 'session'].includes(part)) return scopeLabel(part);
  if (looksLikeFile(part)) return t`Settings file ${ph({ name: fileName(part) })}`;
  if (/^[a-z_]+(\.[a-z_]+)+$/.test(part)) return t`${ph({ agent: vocab.agent })} settings`;
  return t`Set by ${ph({ agent: vocab.agent })}`;
}

/** Where a health fact comes from, in words: each distinct origin once, as a list. */
export function configSourceLabel(source: string): string {
  const labels = source
    .split(/[,;]\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map(sourcePartLabel);
  return formatList([...new Set(labels)]);
}
