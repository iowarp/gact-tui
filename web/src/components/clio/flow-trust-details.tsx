import { FileCodeIcon, FileDiffIcon, KeyRoundIcon, ShieldAlertIcon } from 'lucide-react';
import { useState } from 'react';
import {
  fileName,
  flowTrustAuthor,
  pluginSignInSentence,
  type FlowTrustRequest,
} from '@/lib/plugin-review';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { PluginReviewDialog } from './plugin-review-dialog';
import { t, ph, plural } from '@lingui/core/macro';

/**
 * The compact facts of a flow-trust permission, under its "Running flow …"
 * title, in the card's facts rows: who wrote the plugin, and its file, which
 * opens the plugin's review.
 */
export function FlowTrustDetails({ request }: { request: FlowTrustRequest }) {
  const [open, setOpen] = useState(false);
  const file = request.kind === 'plugin' ? '' : fileName(request.file);
  const subject = request.kind === 'plugin' ? t`Plugin` : t`Flow`;
  const items: KeyValueItem[] = [
    {
      label: t`Trust`,
      icon: <ShieldAlertIcon />,
      value: t`${ph({ author: flowTrustAuthor(request) })}, not trusted yet`,
    },
  ];
  if (request.reviewUrl) {
    items.push({
      label: subject,
      icon: <FileCodeIcon />,
      mono: true,
      title: request.file
        ? t`Review ${ph({ file: request.file })} and its plugin`
        : t`Review the ${ph({ plugin: request.plugin })} plugin`,
      value: (
        <button
          aria-haspopup="dialog"
          className="min-w-0 truncate rounded-sm text-accent-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setOpen(true)}
          type="button"
        >
          {file || t`Review the ${ph({ plugin: request.plugin })} plugin`}
        </button>
      ),
    });
  } else if (file) {
    items.push({
      label: subject,
      icon: <FileCodeIcon />,
      mono: true,
      title: request.file,
      value: (
        <>
          <span className="min-w-0 truncate">{file}</span>
          <span className="shrink-0 font-sans text-meta text-muted-foreground">
            {t`No review available`}
          </span>
        </>
      ),
    });
  }
  if (request.signIns.length > 0) {
    items.push({
      label: t`Sign-ins`,
      icon: <KeyRoundIcon />,
      wrap: true,
      value: (
        <span className="grid gap-0.5">
          {request.signIns.map((line) => (
            <span key={line.name}>{pluginSignInSentence(line)}</span>
          ))}
        </span>
      ),
    });
  }
  if (request.where) {
    items.push({ label: t`For`, value: request.where });
  }
  if (request.changed && request.changed.length > 0) {
    items.push({
      label: t`Changed`,
      icon: <FileDiffIcon />,
      mono: true,
      title: request.changed.join('\n'),
      value: plural(request.changed.length, {
        one: '# file changed since you trusted it',
        other: '# files changed since you trusted it',
      }),
    });
  }
  return (
    <div className="min-w-0" data-slot="flow-trust">
      <KeyValueGrid items={items} variant="facts" />
      {request.reviewUrl ? (
        <PluginReviewDialog onOpenChange={setOpen} open={open} request={request} />
      ) : null}
    </div>
  );
}
