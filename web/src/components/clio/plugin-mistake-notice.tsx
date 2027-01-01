import type { PluginFileMistake } from '@clio/core/v3';
import { TriangleAlertIcon } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { findingPlace } from '@/lib/my-plugins';
import { dismissPluginMistake } from '@/lib/plugin-updates';
import { plural, t } from '@lingui/core/macro';

/**
 * A plugin file this conversation would use has a mistake: what it is, where, and what goes on
 * meanwhile. It is there until the file is mended or the person puts it away.
 */
export function PluginMistakeNotice({
  sessionId,
  mistake,
}: {
  sessionId: string;
  mistake: PluginFileMistake;
}) {
  const { search } = useLocation();
  const { title, more } = mistake;
  const place = findingPlace(mistake);
  return (
    <section
      aria-label={t`${title} has a problem`}
      className="mx-auto mb-2 flex w-full max-w-4xl min-w-0 shrink-0 items-start gap-2 rounded-[10px] border border-destructive/40 bg-card px-3 py-2 text-menu"
      data-slot="plugin-mistake-notice"
      role="status"
    >
      <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="grid min-w-0 flex-1 gap-0.5 break-words">
        <p className="font-medium">{t`The plugin file ${place} has a problem`}</p>
        <p>{mistake.message}</p>
        {mistake.fix ? <p className="text-muted-foreground">{mistake.fix}</p> : null}
        <p className="text-muted-foreground">
          {mistake.runs
            ? t`The version you accepted before stays in use until the file is fixed.`
            : t`Nothing of it is in use until the file is fixed.`}
        </p>
        <Link
          className="justify-self-start text-primary underline-offset-2 hover:underline"
          to={{ pathname: '/settings/plugins', search }}
        >
          {more
            ? plural(more, {
                one: 'See it and # more problem in My plugins',
                other: 'See it and # more problems in My plugins',
              })
            : t`See it in My plugins`}
        </Link>
      </div>
      <IconButton
        icon={<CloseIcon aria-hidden="true" />}
        label={t`Dismiss`}
        onClick={() => dismissPluginMistake(sessionId, mistake)}
        size="sm"
      />
    </section>
  );
}
