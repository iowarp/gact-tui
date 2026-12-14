import type { MessageBlock } from '@clio/core/v3';
import { SyringeIcon } from 'lucide-react';
import { useState } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { usePluginNames } from '@/hooks/use-plugin-names';
import {
  humanizePluginId,
  pluginChangeLabel,
  pluginChangeTools,
  type PluginKind,
} from '@/lib/plugin-presentation';
import { useHasConnection } from '@/providers/connection-provider';
import { ActivityBody, ActivityDisclosure, ActivityRow } from './activity-row';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type InjectionBlock = Extract<MessageBlock, { type: 'injection' }>;

/**
 * A plugin change the agent was told about as an instruction, because its
 * system prompt keeps the plugins it had until the next compaction. Uses the
 * shared collapsible ActivityRow so it aligns with every other transcript row.
 */
export function PluginChangeInjection({ block }: { block: InjectionBlock }) {
  // A bare row (no connection, as in a test) reads ids as words; in the app the
  // connectors and installed plugins name them.
  return useHasConnection() ? (
    <NamedPluginChange block={block} />
  ) : (
    <PluginChangeRow block={block} nameOf={humanizePluginId} />
  );
}

function NamedPluginChange({ block }: { block: InjectionBlock }) {
  const { nameOf, kindOf } = usePluginNames();
  return <PluginChangeRow block={block} kindOf={kindOf} nameOf={nameOf} />;
}

function PluginChangeRow({
  block,
  nameOf,
  kindOf,
}: {
  block: InjectionBlock;
  nameOf: (id: string) => string;
  kindOf?: (id: string) => PluginKind;
}) {
  const [open, setOpen] = useState(false);
  const label = pluginChangeLabel(block.text, nameOf, kindOf);
  const tools = pluginChangeTools(block.text);
  const toolList = tools.join(', ');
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
        name={label}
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
