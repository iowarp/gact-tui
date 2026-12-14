import type { ClosedViewRecord } from '@clio/core/v3';

function formatViewDetail(key: string, value: string): string {
  switch (key) {
    case 'reader':
      return `using ${value}`; // i18n-ignore: draft sent to agent
    case 'format':
      return `as ${value}`; // i18n-ignore: draft sent to agent
    case 'color_by':
      return `colored by ${value}`; // i18n-ignore: draft sent to agent
    case 'field':
    case 'variable':
    case 'array':
    case 'channel':
    case 'column':
      return `showing ${value}`; // i18n-ignore: draft sent to agent
    case 'sheet':
    case 'table':
    case 'layer':
      return `${key} ${value}`; // i18n-ignore: draft sent to agent
    default:
      return `${key} ${value}`; // i18n-ignore: draft sent to agent
  }
}

/**
 * Build an editable composer prompt from the closed view's typed fields.
 * Sent to the agent in English (matching composer-sent agent prompts).
 */
export function buildRelaunchDraft(record: ClosedViewRecord): string {
  const service =
    record.service_name.trim() || record.label.trim() || record.tool_name.trim() || 'the service';
  const fallbackLabel =
    record.label.trim() || record.service_name.trim() || record.tool_name.trim() || 'the service';
  const site = record.site.trim();
  const paths = record.data_paths.map((item) => item.trim()).filter(Boolean);
  const pathText = paths.length > 0 ? paths.join(', ') : '';

  const supportingParts = (record.supporting_files ?? [])
    .map((item) => {
      const filePath = item.path.trim();
      if (!filePath) return '';
      const itemLabel = (item.label ?? '').trim();
      return itemLabel && itemLabel !== filePath
        ? `${itemLabel} from ${filePath}` // i18n-ignore: draft sent to agent
        : filePath;
    })
    .filter(Boolean);

  const detailParts = Object.entries(record.view_details ?? {})
    .map(([key, raw]) => {
      const value = raw.trim();
      return value ? formatViewDetail(key.trim(), value) : '';
    })
    .filter(Boolean);

  if (pathText) {
    const withSupporting =
      supportingParts.length > 0
        ? ` with ${supportingParts.join(', ')}` // i18n-ignore: draft sent to agent
        : '';
    const withDetails = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';
    const launchClause = site
      ? `Can you launch ${service} on ${site} with it?` // i18n-ignore: draft sent to agent
      : `Can you launch ${service} with it?`; // i18n-ignore: draft sent to agent
    return `I'd like to see the data in ${pathText}${withSupporting}${withDetails} again. ${launchClause}`; // i18n-ignore: draft sent to agent
  }

  const runId = record.run_id.trim();
  const runSuffix = runId ? ` (from run ${runId})` : ''; // i18n-ignore: draft sent to agent
  if (site) {
    return `Can you launch ${fallbackLabel} on ${site} again${runSuffix}?`; // i18n-ignore: draft sent to agent
  }
  return `Can you launch ${fallbackLabel} again${runSuffix}?`; // i18n-ignore: draft sent to agent
}
