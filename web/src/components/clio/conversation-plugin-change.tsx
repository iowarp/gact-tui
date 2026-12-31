import type { Connector, MessageBlock, PluginEntry } from '@clio/core/v3';
import { SyringeIcon } from 'lucide-react';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { useConnectors } from '@/hooks/use-connectors';
import { usePluginNames } from '@/hooks/use-plugin-names';
import { usePluginCatalog } from '@/hooks/use-session-agent';
import {
  humanizePluginId,
  pluginChangeLabel,
  pluginChangeParts,
  pluginChangeTools,
  type PluginChangeItem,
  type PluginKind,
} from '@/lib/plugin-presentation';
import { useHasConnection } from '@/providers/connection-provider';
import { ActivityBody, ActivityDisclosure, ActivityRow } from './activity-row';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type InjectionBlock = Extract<MessageBlock, { type: 'injection' }>;

const CONNECTOR_PREFIX = 'connector-';

function pluginLinkState(
  item: PluginChangeItem,
  plugins: readonly PluginEntry[] | undefined,
  connectors: readonly Connector[] | undefined,
): { selectConnection: string } | { selectPluginRef: string } {
  if (item.id.startsWith(CONNECTOR_PREFIX)) {
    return { selectConnection: item.id.slice(CONNECTOR_PREFIX.length) };
  }
  const plugin = plugins?.find((entry) => entry.id === item.id || entry.ref === item.id);
  const connector = connectors?.find(
    (entry) =>
      entry.plugin === item.id ||
      entry.plugin_ref === item.id ||
      (plugin?.follows && entry.id === plugin.follows),
  );
  if (item.kind === 'connector' && connector) {
    return { selectConnection: connector.id };
  }
  return { selectPluginRef: plugin?.ref ?? item.id };
}

/**
 * A plugin change the agent was told about as an instruction, because its
 * system prompt keeps the plugins it had until the next compaction. Uses the
 * shared collapsible ActivityRow so it aligns with every other transcript row.
 */
export function PluginChangeInjection({ block }: { block: InjectionBlock }) {
  // A bare row (no connection, as in a test or exported archive) reads ids as
  // words; in the connected app each plugin name links to its page in Plugins.
  return useHasConnection() ? (
    <NamedPluginChange block={block} />
  ) : (
    <PluginChangeRow block={block} nameOf={humanizePluginId} />
  );
}

function NamedPluginChange({ block }: { block: InjectionBlock }) {
  const { nameOf, kindOf } = usePluginNames();
  const catalog = usePluginCatalog();
  const connectors = useConnectors();
  const inRouter = useInRouterContext();
  return (
    <PluginChangeRow
      block={block}
      connectors={connectors.data}
      kindOf={kindOf}
      linkable={inRouter}
      nameOf={nameOf}
      plugins={catalog.data?.plugins}
    />
  );
}

function PluginChangeLinks({
  text,
  nameOf,
  kindOf,
  plugins,
  connectors,
}: {
  text: string;
  nameOf: (id: string) => string;
  kindOf?: (id: string) => PluginKind;
  plugins?: readonly PluginEntry[];
  connectors?: readonly Connector[];
}): ReactNode {
  const location = useLocation();
  const { heading, items, count } = pluginChangeParts(text, nameOf, kindOf);
  if (!items.length) {
    return count ? `${heading} (${count})` : heading;
  }
  return (
    <>
      {heading}
      {': '}
      {items.map((item, index) => (
        <Fragment key={`${item.sign}${item.id}`}>
          {index > 0 ? ', ' : null}
          {item.sign}
          <Link
            aria-label={t`Open ${item.name} in Plugins`}
            className="rounded-xs text-primary underline decoration-primary/40 underline-offset-3 transition-colors hover:decoration-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            state={pluginLinkState(item, plugins, connectors)}
            to={{ pathname: '/settings/plugins', search: location.search }}
          >
            {item.name}
          </Link>
        </Fragment>
      ))}
      {count ? ` (${count})` : null}
    </>
  );
}

function PluginChangeRow({
  block,
  nameOf,
  kindOf,
  linkable = false,
  plugins,
  connectors,
}: {
  block: InjectionBlock;
  nameOf: (id: string) => string;
  kindOf?: (id: string) => PluginKind;
  linkable?: boolean;
  plugins?: readonly PluginEntry[];
  connectors?: readonly Connector[];
}) {
  const [open, setOpen] = useState(false);
  const label = pluginChangeLabel(block.text, nameOf, kindOf);
  const tools = pluginChangeTools(block.text);
  const toolList = tools.join(', ');
  const nameNode: ReactNode = linkable ? (
    <PluginChangeLinks
      connectors={connectors}
      kindOf={kindOf}
      nameOf={nameOf}
      plugins={plugins}
      text={block.text}
    />
  ) : (
    label
  );
  return (
    <Collapsible
      className="min-w-0 max-w-full"
      data-slot="harness-injection"
      data-source={block.source}
      onOpenChange={setOpen}
      open={open}
    >
      <ActivityRow
        disclosure={
          <ActivityDisclosure
            asChildTrigger={(button) => <CollapsibleTrigger asChild>{button}</CollapsibleTrigger>}
            label={open ? t`Hide ${label}` : t`Show ${label}`}
            open={open}
          />
        }
        icon={<SyringeIcon className="size-3.5" />}
        name={nameNode}
        onOpenChange={setOpen}
        open={open}
      />
      <CollapsibleContent>
        <ActivityBody className="grid gap-2" data-slot="plugin-change-details" label={label}>
          <p className="text-caption text-muted-foreground">
            {t`Sent to the agent as an instruction. Its system prompt updates at the next compaction.`}
          </p>
          {tools.length ? (
            <p className="text-caption">
              <Trans>
                The agent can call these tools now: <span className="font-mono">{toolList}</span>
              </Trans>
            </p>
          ) : null}
          <pre className="min-w-0 rounded-md bg-muted/50 p-2 font-mono text-xs leading-5 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
            {block.text}
          </pre>
        </ActivityBody>
      </CollapsibleContent>
    </Collapsible>
  );
}
