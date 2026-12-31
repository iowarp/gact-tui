import type { RemovalPreview } from '@clio/core/v3';
import { Badge } from '@clio/view-kit/react/badge';
import { removalPreviewReason } from '@/lib/plugin-presentation';
import { plural, t } from '@lingui/core/macro';

export interface PluginRemovalCascadeProps {
  /** The plugin the person asked to remove. */
  plugin: string;
  /** Its name in words (a connector's plugin: the connector's name); the id otherwise. */
  name?: string;
  preview?: RemovalPreview;
  previewPending: boolean;
  previewError?: string;
}

/**
 * Removing a plugin removes every plugin that requires it, and a pack once
 * none of its members remain. This is the cascade the service computed, shown
 * in the plugin-change dialog before anything changes.
 */
export function PluginRemovalCascade({
  plugin,
  name,
  preview,
  previewPending,
  previewError,
}: PluginRemovalCascadeProps) {
  const dependents = (preview?.removes ?? []).filter((row) => row.id !== plugin);
  const named = name || plugin;
  const tools = preview?.tools_removed ?? [];
  return (
    <div className="space-y-3" aria-live="polite">
      {previewPending ? <p role="status">{t`Checking what depends on ${named}…`}</p> : null}
      {previewError ? (
        <p role="alert" className="text-destructive">
          {t`The removal could not be previewed: ${previewError}`}
        </p>
      ) : null}
      {preview && dependents.length ? (
        <section aria-label={t`Plugins that leave too`} className="space-y-2">
          <p className="font-medium">
            {plural(dependents.length, {
              one: `One more plugin leaves with ${named}:`,
              other: `# more plugins leave with ${named}:`,
            })}
          </p>
          <ul className="grid gap-1.5">
            {dependents.map((row) => (
              <li className="flex flex-wrap items-center gap-2" key={row.id}>
                <span className="font-medium">{row.id}</span>
                <span className="text-xs text-muted-foreground">
                  {removalPreviewReason(row.reason)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {preview && !dependents.length ? <p>{t`No other plugin depends on ${named}.`}</p> : null}
      {preview && tools.length ? (
        <section aria-label={t`Tools that leave`} className="space-y-1.5">
          <p className="text-muted-foreground">
            {plural(tools.length, {
              one: 'This tool is no longer available:',
              other: 'These # tools are no longer available:',
            })}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {tools.map((tool) => (
              <Badge key={tool} variant="outline" className="font-mono">
                {tool}
              </Badge>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
