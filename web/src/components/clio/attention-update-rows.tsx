import type { SystemVersionStatus } from './version-check-issue';
import { NoticeFrame } from './attention-notice-frame';
import { ListRow } from './primitives/list-row';
import { ProductUpdateIcon } from './product-update-summary';
import { attentionUpdate } from './version-check-issue';
import { t } from '@lingui/core/macro';

export function AttentionUpdateRows({ versions }: { versions: SystemVersionStatus }) {
  const { mismatch, checkIssue } = attentionUpdate(versions);
  const updateReady = versions.state === 'available';
  return (
    <>
      {mismatch ? (
        <NoticeFrame
          className="min-h-[46px] rounded-[6px] px-2 py-1.5"
          data-slot="attention-update-mismatch"
          subject="the version mismatch notice"
        >
          {(expanded) => (
            <ListRow
              description={mismatch}
              expanded={expanded}
              hoverText={{ description: mismatch }}
              icon={<ProductUpdateIcon state="mismatch" />}
              primaryAction={
                versions.desktopShell && versions.mismatch?.repairAvailable ? (
                  <button
                    className="hover:underline disabled:opacity-50"
                    disabled={versions.updating}
                    onClick={() => versions.updateAll()}
                    type="button"
                  >
                    {t`Repair`}
                  </button>
                ) : undefined
              }
              title={
                <span className="font-semibold text-foreground">{t`Runtime is older than this app`}</span>
              }
              variant="notice"
            />
          )}
        </NoticeFrame>
      ) : null}
      {updateReady ? (
        <NoticeFrame
          className="min-h-[46px] rounded-[6px] px-2 py-1.5"
          data-slot="attention-update"
          subject="the update notice"
        >
          {(expanded) => (
            <ListRow
              description={versions.message}
              expanded={expanded}
              hoverText={{ description: versions.message }}
              icon={<ProductUpdateIcon state={versions.state} />}
              primaryAction={
                versions.desktopShell ? (
                  <button
                    className="hover:underline disabled:opacity-50"
                    disabled={versions.updating}
                    onClick={() => versions.updateAll()}
                    type="button"
                  >
                    {t`Update`}
                  </button>
                ) : undefined
              }
              title={<span className="font-semibold text-foreground">{t`Update ready`}</span>}
              variant="notice"
            />
          )}
        </NoticeFrame>
      ) : null}
      {checkIssue ? (
        <NoticeFrame
          className="min-h-[46px] rounded-[6px] px-2 py-1.5"
          data-slot="attention-update-issue"
          subject="the update check notice"
        >
          {(expanded) => (
            <ListRow
              description={checkIssue}
              expanded={expanded}
              hoverText={{ description: checkIssue }}
              icon={<ProductUpdateIcon state="unavailable" />}
              title={
                <span className="font-semibold text-foreground">{t`Couldn't check for updates`}</span>
              }
              variant="notice"
            />
          )}
        </NoticeFrame>
      ) : null}
    </>
  );
}
