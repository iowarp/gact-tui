import { useMemo } from 'react';
import type { ViewOpening } from '@clio/core/v3';
import { useConnectionSettings } from '@/providers/connection-provider';
import { StateView } from '@clio/view-kit/react/state-view';
import { WorkbenchEmbedHost } from '../workbench-embed-host';
import { EMBED_IFRAME_FILL_CLASS, embedIframeStyle } from '../workbench-embed-style';
import { PageButtons } from './page-controls';
import type { PageSession, PageState } from './page-session';
import { AccessAsk, HostAsk, LinkAsk } from './view-asks';
import { ViewSave } from './view-save';
import { ph, t } from '@lingui/core/macro';

/**
 * The plugin's page in its frame. The frame is CLIO's own outer document, sandboxed without an
 * origin, and holds the page in a second one; only messages pass. A browser loads a frame again
 * when it moves in the document, so what comes and goes around it is beside it, never above it
 * in the tree.
 */
export function PageFrame({
  opening,
  page,
  session,
}: {
  opening: ViewOpening;
  page: PageState;
  session: PageSession;
}) {
  const { settings } = useConnectionSettings();
  const address = useMemo(
    () => new URL(opening.frame, settings.endpoint).toString(),
    [opening.frame, settings.endpoint],
  );
  const { title } = opening;
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="plugin-view" data-view={opening.view}>
      <PageButtons buttons={page.controls.buttons} onUse={session.control} />
      <div className="contents">
        {page.access ? (
          <AccessAsk
            key={page.access.file}
            onAnswer={session.answerAccess}
            question={page.access}
          />
        ) : null}
        {page.hosts.map((question) => (
          <HostAsk
            key={`${question.host} ${question.method} ${question.sign_in}`}
            onAnswer={session.answerHost}
            question={question}
          />
        ))}
        {page.link ? <LinkAsk key={page.link.url} opening={opening} question={page.link} /> : null}
        {page.save ? (
          <ViewSave
            key={page.save.review.proposal}
            opening={opening}
            proposals={session.proposals}
            save={page.save}
          />
        ) : null}
      </div>
      <WorkbenchEmbedHost fill observeResize={false}>
        {({ theme }) => (
          <>
            <iframe
              aria-label={title}
              className={EMBED_IFRAME_FILL_CLASS}
              key={page.loads}
              ref={session.attach}
              referrerPolicy="no-referrer"
              sandbox="allow-scripts"
              src={address}
              style={embedIframeStyle(theme, true)}
            />
            {page.drawn ? null : (
              <StateView
                className="absolute inset-0 bg-background"
                kind="loading"
                size="viewer"
                title={t`Loading ${ph({ title })}`}
              />
            )}
          </>
        )}
      </WorkbenchEmbedHost>
    </div>
  );
}
