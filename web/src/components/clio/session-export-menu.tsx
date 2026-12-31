import { useEffect, useId, useState } from 'react';
import type {
  SessionDocumentOmissionsSummary,
  SessionExportMode,
  SessionExportOptions,
} from '@clio/core/v3';
import { BoxIcon, CheckIcon, DownloadIcon, FileTextIcon } from 'lucide-react';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@clio/view-kit/react/dropdown-menu';
import { formatList } from '@clio/view-kit/react/locale-format';
import { cn } from '@clio/view-kit/react/cn';
import { KeyMenuItem } from './menu-key-items';
import { ResponsiveMenuSub } from './responsive-menu-sub';
import { plural, t } from '@lingui/core/macro';

type OmissionPreviewResult =
  | { mode: SessionExportMode; status: 'ready'; summary: SessionDocumentOmissionsSummary }
  | { mode: SessionExportMode; status: 'error' };

function formatOmittedCounts(passages: number, images: number): string {
  return formatList([
    plural(passages, { one: '# passage', other: '# passages' }),
    plural(images, { one: '# image', other: '# images' }),
  ]);
}

/**
 * One download: with nothing ticked it is the transcript as HTML; ticking
 * files makes it a ZIP of the transcript plus those files. Workspace files
 * imply the agent's artifacts.
 */
export function SessionExportMenu({
  onExport,
  onPreviewOmissions,
}: {
  onExport: (mode: SessionExportMode, options?: SessionExportOptions) => void;
  onPreviewOmissions?: (
    mode: SessionExportMode,
    signal?: AbortSignal,
  ) => Promise<SessionDocumentOmissionsSummary>;
}) {
  const [effects, setEffects] = useState(false);
  const [full, setFull] = useState(false);
  const [omitDocumentContent, setOmitDocumentContent] = useState(false);
  const [previewResult, setPreviewResult] = useState<OmissionPreviewResult | null>(null);
  const mode: SessionExportMode = full ? 'full' : effects ? 'effects' : 'transcript';

  useEffect(() => {
    if (!omitDocumentContent || !onPreviewOmissions) return;
    const controller = new AbortController();
    onPreviewOmissions(mode, controller.signal)
      .then((summary) => {
        if (!controller.signal.aborted) {
          setPreviewResult({ mode, status: 'ready', summary });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPreviewResult({ mode, status: 'error' });
        }
      });
    return () => controller.abort();
  }, [mode, omitDocumentContent, onPreviewOmissions]);

  const activePreview = previewResult?.mode === mode ? previewResult : null;

  const options = (
    <>
      <DropdownMenuLabel>{t`Transcript is always included`}</DropdownMenuLabel>
      <ExportOption
        checked={effects}
        description={t`files the agent made`}
        label={t`Artifacts`}
        onCheckedChange={(value) => {
          setEffects(value);
          if (!value) setFull(false);
        }}
      />
      <ExportOption
        checked={full}
        description={t`can be large`}
        label={t`Workspace files`}
        onCheckedChange={(value) => {
          setFull(value);
          if (value) setEffects(true);
        }}
      />
      <ExportOption
        checked={omitDocumentContent}
        description={t`passages and images`}
        label={t`Omit attached document content`}
        onCheckedChange={setOmitDocumentContent}
      />
      {omitDocumentContent && onPreviewOmissions ? (
        <div
          aria-live="polite"
          className="mx-2 my-1 rounded-md border border-border/60 bg-muted/40 px-2.5 py-1.5 text-caption"
          data-slot="document-omissions-summary"
        >
          {!activePreview ? (
            <p className="text-muted-foreground">{t`Counting attached document content…`}</p>
          ) : activePreview.status === 'error' ? (
            <p className="text-muted-foreground">
              {t`Omission counts will be computed during export`}
            </p>
          ) : activePreview.summary.documents.length === 0 ? (
            <p className="text-muted-foreground">
              {t`No attached document passages or images found`}
            </p>
          ) : (
            <div className="space-y-1">
              <p className="text-muted-foreground">{t`Omitted per document`}</p>
              {activePreview.summary.documents.map((item) => (
                <div className="flex items-baseline justify-between gap-2" key={item.document}>
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {item.document}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatOmittedCounts(item.passages, item.images)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
      <DropdownMenuSeparator />
      <KeyMenuItem
        icon={effects ? BoxIcon : FileTextIcon}
        label={effects ? t`Download ZIP` : t`Download HTML`}
        menuKey="S"
        onSelect={() =>
          onExport(
            mode,
            omitDocumentContent
              ? { omitDocumentContent: true, omitDocumentRenders: true }
              : undefined,
          )
        }
      />
    </>
  );
  return (
    <ResponsiveMenuSub icon={DownloadIcon} label={t`Export`} width={408}>
      {options}
    </ResponsiveMenuSub>
  );
}

function ExportOption({
  checked,
  label,
  description,
  onCheckedChange,
}: {
  checked: boolean;
  label: string;
  description: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <DropdownMenuCheckboxItem
      aria-describedby={`${id}-description`}
      // i18n-ignore: element id reference
      aria-labelledby={`${id}-label`}
      checked={checked}
      className="pr-2 whitespace-nowrap [&>[data-slot=dropdown-menu-checkbox-item-indicator]]:hidden"
      onCheckedChange={(value) => onCheckedChange(value === true)}
      onSelect={(event) => event.preventDefault()}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
          checked
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-input dark:bg-input/30',
        )}
      >
        {checked ? <CheckIcon className="size-3.5" /> : null}
      </span>
      <span id={`${id}-label`}>{label}</span>
      <span className="min-w-0 truncate text-muted-foreground" id={`${id}-description`}>
        {description}
      </span>
    </DropdownMenuCheckboxItem>
  );
}
