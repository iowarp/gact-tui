import type { LanguageModelPreset } from '@clio/core/v3';
import { LoaderCircleIcon, ServerIcon } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import { useState } from 'react';
import { Input } from '@clio/view-kit/react/input';
import { Select, SelectContent, SelectItem } from '@clio/view-kit/react/select';
import { useSavedServers } from '@/hooks/use-saved-servers';
import {
  CUSTOM_SERVER_PRESET_ID,
  normalizeServerAddress,
  savedCheckSentence,
} from '@/lib/local-servers';
import { tourAnchor } from '@/lib/school/anchors';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { SettingsSelectField } from '@clio/view-kit/react/select-field';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { SettingsRow } from './settings-row';
import { t, ph } from '@lingui/core/macro';

const OTHER = 'other';

/**
 * Add a model server: one of the known runtimes at its address, or any
 * OpenAI-compatible address (a vLLM or llama.cpp on a cluster node or another
 * machine). The service saves it and checks it at once; the dialog ends on
 * what the check found.
 */
export function SettingsAddServerDialog({
  open,
  onOpenChange,
  runtimes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Known local runtimes (Ollama, LM Studio, llama.cpp); "Other" is always offered. */
  runtimes: readonly LanguageModelPreset[];
}) {
  const inPractice = usePracticeLayer();
  const [kind, setKind] = useState(OTHER);
  const [label, setLabel] = useState(() => (inPractice ? t`GPU node` : ''));
  const [draft, setDraft] = useState(() => (inPractice ? 'http://gpu-node.example:8000/v1' : ''));
  const { save } = useSavedServers();
  const runtime = runtimes.find((preset) => preset.id === kind);
  const address = normalizeServerAddress(draft, runtime?.provider === 'ollama' ? '/' : '/v1');
  const added = save.data;
  const kinds = [
    ...runtimes
      .filter((preset) => preset.id !== CUSTOM_SERVER_PRESET_ID)
      .map((preset) => ({ value: preset.id, label: preset.label })),
    { value: OTHER, label: t`Other` },
  ];

  function close(nextOpen: boolean) {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      setKind(OTHER);
      setLabel(inPractice ? t`GPU node` : '');
      setDraft(inPractice ? 'http://gpu-node.example:8000/v1' : '');
      save.reset();
    }
  }

  function add() {
    if (!address || save.isPending) return;
    save.mutate(
      runtime ? { address, presetId: runtime.id } : { address, label: label.trim() || undefined },
    );
  }

  return (
    <DialogFrame
      cancelLabel={added ? t`Done` : t`Cancel`}
      confirm={
        added ? undefined : { label: t`Add`, onConfirm: add, disabled: !address || save.isPending }
      }
      icon={<ServerIcon className="size-4" />}
      onOpenChange={close}
      open={open}
      srDescription={t`Add a model server on this computer, another machine or a cluster node.`}
      title={t`Add server`}
    >
      {added ? (
        <p
          className="py-2"
          data-slot="add-server-result"
          role="status"
          {...tourAnchor('provider-add-server')}
        >
          {t`${ph({ label: added.label })} was added. ${ph({ check: savedCheckSentence(added.check) })}`}
        </p>
      ) : (
        <form
          data-slot="add-server-dialog"
          {...tourAnchor('provider-add-server')}
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <SettingsRow
            fullWidth
            info={t`A known runtime, or Other for any OpenAI-compatible address (vLLM or llama.cpp on a cluster node or another machine).`}
            title={t`Kind`}
          >
            <Select onValueChange={setKind} value={kind}>
              <SelectPrimitive.Trigger asChild>
                <SettingsSelectField
                  aria-label={t`Server kind`}
                  className="w-full"
                  icon={<ServerIcon />}
                  id="add-server-kind"
                  value={kinds.find((option) => option.value === kind)?.label}
                />
              </SelectPrimitive.Trigger>
              <SelectContent>
                {kinds.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
          {runtime ? null : (
            <SettingsRow fullWidth htmlFor="add-server-name" title={t`Name`}>
              <Input
                id="add-server-name"
                onChange={(event) => setLabel(event.target.value)}
                placeholder={t`Optional`}
                value={label}
              />
            </SettingsRow>
          )}
          <SettingsRow
            fullWidth
            htmlFor="add-server-address"
            info={t`On this computer, another machine or a cluster node. It is checked as soon as it is added.`}
            stacked
            title={t`Address`}
          >
            <Input
              aria-label={t`Server address`}
              autoComplete="url"
              className="w-full font-mono"
              data-initial-focus=""
              id="add-server-address"
              onChange={(event) => setDraft(event.target.value)}
              // i18n-ignore: an example value in the field's own syntax, not words
              placeholder={runtime?.api_base || 'http://my-server:8000/v1'}
              value={draft}
            />
          </SettingsRow>
          {save.isPending ? (
            <p className="flex items-center gap-1.5 pt-2 text-muted-foreground" role="status">
              <LoaderCircleIcon aria-hidden="true" className="size-4 motion-safe:animate-spin" />
              {t`Adding and checking…`}
            </p>
          ) : save.error ? (
            <p className="truncate pt-2 text-destructive" role="alert">
              {save.error.message}
            </p>
          ) : null}
          <button className="hidden" type="submit" />
        </form>
      )}
    </DialogFrame>
  );
}
