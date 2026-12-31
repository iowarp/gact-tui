import { CheckCircle2Icon, CircleDashedIcon, CircleSlashIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Switch } from '@/components/ui/switch';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { schoolCatalog } from '@/lib/school/catalog';
import { useSchool } from '@/lib/school/context';
import type { TutorialStatus } from '@/lib/school/types';
import { useCloseSettingsWindow } from '@/lib/settings-window-close';
import { SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { t } from '@lingui/core/macro';

function statusLabel(status: TutorialStatus | undefined): string {
  if (status === 'completed') return t`Completed`;
  if (status === 'dismissed') return t`Skipped`;
  return t`Not started`;
}

function StatusIcon({ status }: { status: TutorialStatus | undefined }) {
  if (status === 'completed') {
    return <CheckCircle2Icon aria-hidden="true" className="size-3.5 text-primary" />;
  }
  if (status === 'dismissed') {
    return <CircleSlashIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />;
  }
  return <CircleDashedIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />;
}

/**
 * Settings > CLIO School: toggle first-visit triggers and launch or replay any
 * interactive tutorial in its isolated practice stage.
 */
export function SchoolSettings() {
  const brandName = useSettingsBrandName();
  const school = useSchool();
  const close = useCloseSettingsWindow();

  return (
    <div className="space-y-2">
      <SettingsSectionHeading
        description={t`Interactive walkthroughs in a practice space. Nothing you do in a tutorial changes your real workspace, settings, or keys.`}
        title={t`${brandName} School`}
      />
      <SettingsRow
        htmlFor="school-auto-start"
        info={t`Offers a short walkthrough the first time you visit a section. You can always start or replay any tutorial below.`}
        inlineControl
        title={t`Offer a tutorial on first visit`}
      >
        <Switch
          checked={school.record.autoStart}
          id="school-auto-start"
          onCheckedChange={school.setAutoStart}
        />
      </SettingsRow>
      <div className="divide-y divide-border/60 border-t border-border/60 pt-1">
        {schoolCatalog().map((entry) => {
          const outcome = school.record.tutorials[entry.id];
          const status = outcome?.status;
          const started = status !== undefined;
          return (
            <SettingsRow
              description={entry.summary}
              inlineControl
              key={entry.id}
              title={entry.title}
            >
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <StatusIcon status={status} />
                  <span>{statusLabel(status)}</span>
                </span>
                <Button
                  data-school-launch={entry.id}
                  onClick={() => {
                    school.start(entry.id);
                    // A page tutorial opens its own Settings page; others run over a workspace.
                    if (!entry.route) close?.();
                  }}
                  size="sm"
                  variant="outline"
                >
                  {started ? t`Replay` : t`Start`}
                </Button>
              </div>
            </SettingsRow>
          );
        })}
      </div>
    </div>
  );
}
