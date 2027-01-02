import { useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import type { ViewOpening } from '@clio/core/v3';
import { useConnectionSettings } from '@/providers/connection-provider';
import { StateView } from '@clio/view-kit/react/state-view';
import { WorkbenchEmbedHost } from '../workbench-embed-host';
import { EMBED_IFRAME_FILL_CLASS, embedIframeStyle } from '../workbench-embed-style';
import { PageButtons } from './page-controls';
import { PageListening } from './page-listening';
import { ConversationHostAsks } from './page-questions';
import { PageSilent } from './page-silent';
import { PageUses } from './page-uses';
import type { PageSession, PageState } from './page-session';
import { SavedPage } from './saved-page-context';
import { AccessAsk, HostAsk, LinkAsk, SignInAsk } from './view-asks';
import { ViewSave } from './view-save';
import { ph, t } from '@lingui/core/macro';

/** Gives a saved page its files when its frame asks: at the first load, and at each reload. */
function useSavedPage(session: PageSession) {
  const saved = useContext(SavedPage);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const attach = useCallback(
    (element: HTMLIFrameElement | null) => {
      frame.current = element;
      session.attach(element);
    },
    [session],
  );
  useEffect(() => {
    if (!saved) return;
    const give = (event: MessageEvent<{ savedPage?: unknown } | null>) => {
      const page = frame.current?.contentWindow;
      if (!page || event.source !== page || event.data?.savedPage === undefined) return;
      event.stopImmediatePropagation();
      saved.start().then(
        ({ message, transfer }) => page.postMessage(message, '*', transfer),
        (error: unknown) => console.error('A saved page could not be shown:', error),
      );
    };
    // Before the page's own messages are listened to: this one is not of the protocol.
    window.addEventListener('message', give, { capture: true });
    return () => window.removeEventListener('message', give, { capture: true });
  }, [saved]);
  return { attach, saved };
}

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
  const { attach, saved } = useSavedPage(session);
  const { title } = opening;
  return (
    <div className="flex h-full min-h-0 flex-col" data-slot="plugin-view" data-view={opening.view}>
      <PageButtons buttons={page.controls.buttons} onUse={session.control} />
      <PageSilent />
      <PageUses onTurn={session.turn} uses={page.uses} />
      {page.listening ? (
        <PageListening
          sends={page.uses.some(({ capability, on }) => capability === 'send_messages' && on)}
        />
      ) : null}
      <div className="contents">
        {page.access ? (
          <AccessAsk
            key={`${page.access.capability} ${page.access.file} ${page.access.sign_in?.name}`}
            onAnswer={session.answerAccess}
            question={page.access}
          />
        ) : page.lacks ? (
          <SignInAsk
            key={`later ${page.lacks.sign_in.name}`}
            later
            onAnswer={session.answerAccess}
            onGiven={session.given}
            question={page.lacks}
          />
        ) : null}
        {page.hosts.map((question) => (
          <HostAsk
            key={`${question.host} ${question.method} ${question.sign_in}`}
            onAnswer={session.answerHost}
            question={question}
          />
        ))}
        {opening.session_id ? <ConversationHostAsks opening={opening} /> : null}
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
              // Sound, video on the whole screen, and copying on the person's click: every page may.
              allow="autoplay *; fullscreen *; picture-in-picture *; clipboard-write *"
              aria-label={title}
              className={EMBED_IFRAME_FILL_CLASS}
              key={page.loads}
              ref={attach}
              referrerPolicy="no-referrer"
              sandbox="allow-scripts"
              {...(saved ? { srcDoc: saved.document } : { src: address })}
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
