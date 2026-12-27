import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { PRIMARY_SESSION_KINDS } from '@/lib/recent-sessions';
import { startedWithMessage } from '@/lib/startup-first-message';
import { findCatalogEntry } from '@/lib/school/catalog';
import { IN_PLACE_OFFER_CLASS, LIVE_TUTORIAL_HOST } from '@/lib/school/live-host';
import { useLiveLocation } from '@/lib/live-location';
import { isSettingsRoute } from '@/lib/settings-window-route';
import { connectionScope } from '@/lib/connection-scope';
import { returnRouteFromState } from '@/lib/workspace-route-memory';
import { SchoolContext, type StartTutorialOptions } from '@/lib/school/context';
import {
  ensureSchoolRecord,
  firstRunStep,
  isTriggerDue,
  markExistingInstall,
  readSchoolRecord,
  recordTutorialOutcome,
  subscribeSchoolRecord,
  updateSchoolAutoStart,
} from '@/lib/school/record';
import type {
  Placement,
  Resume,
  SchoolRecord,
  Tutorial,
  TutorialId,
  TutorialStatus,
} from '@/lib/school/types';
import { useConnectionSettings } from '@/providers/connection-provider';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { t } from '@lingui/core/macro';

const loadSchoolSession = () => import('./school-session');
const SchoolSession = lazy(() =>
  loadSchoolSession().then((module) => ({ default: module.SchoolSession })),
);

/** Poll interval while another dialog or Settings window is still closing. */
const WAIT_MS = 250;
/** How long a walkthrough offer stays up before fading unanswered. */
const OFFER_DURATION_MS = 15_000;

interface PendingRequest {
  id: TutorialId;
  resume?: Resume;
}

/**
 * Survives detached Settings window remounts: closing a Settings window with no
 * workspace behind it remounts the app, so the request outlives this provider.
 */
let pendingRequest: PendingRequest | undefined;

export function SchoolProvider({ children }: { children: ReactNode }) {
  // Settings sections move the live location only; a page tutorial follows them.
  const location = useLiveLocation();
  const navigate = useNavigate();
  const [record, setRecord] = useState<SchoolRecord>(() => ensureSchoolRecord());
  const [pending, setPendingState] = useState<PendingRequest | undefined>(() => pendingRequest);
  const [activeTutorial, setActiveTutorial] = useState<Tutorial>();
  const [activeResume, setActiveResume] = useState<Resume>();
  const [activePlacement, setActivePlacement] = useState<Placement>();
  const [index, setIndex] = useState<number>();
  const [deciding, setDeciding] = useState(
    () => firstRunStep(readSchoolRecord()) === 'check-service',
  );
  const loadingIdRef = useRef<TutorialId | undefined>(undefined);
  const offeredRef = useRef<Set<TutorialId>>(new Set());
  const offerToastsRef = useRef<
    Map<TutorialId, { toastId: string | number; suppressDecline: () => void }>
  >(new Map());

  useEffect(() => {
    return subscribeSchoolRecord(() => {
      setRecord(ensureSchoolRecord());
    });
  }, []);

  const setPending = useCallback((next: PendingRequest | undefined) => {
    pendingRequest = next;
    setPendingState(next);
  }, []);

  const active = activeTutorial !== undefined && index !== undefined;

  const start = useCallback(
    (id: TutorialId, options?: StartTutorialOptions) => {
      const entry = findCatalogEntry(id);
      if (!entry) return;
      // One guide at a time: a starting tutorial withdraws every open offer
      // without counting it as declined.
      for (const [offeredId, openOffer] of offerToastsRef.current) {
        openOffer.suppressDecline();
        toast.dismiss(openOffer.toastId);
        offeredRef.current.delete(offeredId);
      }
      offerToastsRef.current.clear();
      void loadSchoolSession();
      void entry.load();
      setActiveTutorial(undefined);
      setActivePlacement(undefined);
      setIndex(undefined);
      setPending({ id, resume: options?.resume });
    },
    [setPending],
  );

  const intercept = useCallback(
    (id: TutorialId, resume?: Resume): boolean => {
      if (active || pendingRequest) return false;
      const entry = findCatalogEntry(id);
      if (!entry) return false;
      const latest = ensureSchoolRecord();
      if (!isTriggerDue(latest, id, inTauri(), entry.requires)) return false;
      start(id, { resume });
      return true;
    },
    [active, start],
  );

  const offer = useCallback(
    (id: TutorialId) => {
      if (active || deciding || pendingRequest || offeredRef.current.has(id)) return;
      const entry = findCatalogEntry(id);
      if (!entry) return;
      const latest = ensureSchoolRecord();
      if (!isTriggerDue(latest, id, inTauri(), entry.requires)) return;
      offeredRef.current.add(id);
      let suppressDecline = false;
      const markDeclined = () => {
        offerToastsRef.current.delete(id);
        if (!suppressDecline) setRecord(recordTutorialOutcome(id, 'dismissed'));
      };
      const toastId = toast(entry.title, {
        description: entry.route
          ? t`Take a quick walkthrough of this page?`
          : t`Take a quick practice walkthrough?`,
        className: entry.route ? IN_PLACE_OFFER_CLASS : undefined,
        duration: OFFER_DURATION_MS,
        action: {
          label: t`Start`,
          onClick: () => {
            suppressDecline = true;
            offerToastsRef.current.delete(id);
            start(id);
          },
        },
        onDismiss: markDeclined,
        // An unanswered offer is neither accepted nor declined: it fades and
        // stays quiet for the rest of this launch.
        onAutoClose: () => {
          offerToastsRef.current.delete(id);
        },
      });
      offerToastsRef.current.set(id, {
        toastId,
        suppressDecline: () => {
          suppressDecline = true;
        },
      });
    },
    [active, deciding, start],
  );

  const setAutoStart = useCallback((autoStart: boolean) => {
    setRecord(updateSchoolAutoStart(autoStart));
    if (!autoStart) {
      setDeciding(false);
    }
  }, []);

  const decided = useCallback(() => setDeciding(false), []);
  // The person's first job is to chat, so a fresh install offers the basics
  // like every other walkthrough instead of covering the first screen.
  // The offer waits for `decided`, which settles right after this is marked.
  const basicsDue = useRef(false);
  useFirstRunStart(
    useCallback(() => {
      basicsDue.current = true;
    }, []),
    decided,
    active || Boolean(pending),
  );
  useEffect(() => {
    if (!basicsDue.current || deciding) return;
    basicsDue.current = false;
    offer('basics');
  }, [deciding, offer]);

  const onWorkspace = location.pathname.startsWith('/workspaces/');
  const { settings } = useConnectionSettings();
  const { endpoint } = settings;
  const scope = connectionScope(settings);

  useEffect(() => {
    if (!pending) return;
    // Wait for the transient "/" redirect route to settle onto a workspace;
    // starting a tutorial on "/" gets wiped when AppErrorBoundary remounts.
    if (location.pathname === '/') return;
    const entry = findCatalogEntry(pending.id);
    if (!entry) return;
    const needsWorkspace = entry.placement !== 'window';
    if (needsWorkspace && !onWorkspace) return;
    if (entry.route && !location.pathname.startsWith(entry.route)) {
      // Keep the page behind Settings: inside Settings the window's own state, from
      // a workspace that workspace. Losing it remounts the app mid-start.
      const state = isSettingsRoute(location.pathname)
        ? location.state
        : {
            endpoint,
            scope,
            from: onWorkspace
              ? location.pathname
              : returnRouteFromState(location.state, endpoint, scope),
          };
      void navigate(entry.route, { state });
      return;
    }

    // A page tutorial runs inside the window that shows its page; any other
    // dialog has to close first.
    const blocking = entry.route
      ? `:is([data-slot="dialog-content"], [role="alertdialog"]):not(${LIVE_TUTORIAL_HOST})`
      : '[data-slot="dialog-content"], [role="alertdialog"]';
    const timer = window.setInterval(() => {
      if (document.querySelector(blocking)) return;
      window.clearInterval(timer);
      if (loadingIdRef.current === entry.id) return;
      loadingIdRef.current = entry.id;
      const request = pending;
      setPending(undefined);
      void entry
        .load()
        .then(({ tutorial }) => {
          loadingIdRef.current = undefined;
          setActiveTutorial(tutorial);
          setActivePlacement(tutorial.placement);
          setActiveResume(() => request.resume);
          setIndex(0);
        })
        .catch(() => {
          loadingIdRef.current = undefined;
        });
    }, WAIT_MS);
    return () => window.clearInterval(timer);
  }, [endpoint, location.pathname, location.state, navigate, onWorkspace, pending, scope, setPending]);

  const finish = useCallback(
    (status: TutorialStatus) => {
      if (!activeTutorial) return;
      const resume = activeResume;
      setRecord(recordTutorialOutcome(activeTutorial.id, status));
      toast.dismiss();
      setActiveTutorial(undefined);
      setActivePlacement(undefined);
      setActiveResume(undefined);
      setIndex(undefined);
      if (resume) {
        if (typeof resume === 'function') {
          resume();
        } else {
          void navigate(resume.to, { state: resume.state });
        }
      }
    },
    [activeResume, activeTutorial, navigate],
  );

  // Navigating away from a workspace closes a workspace-hosted tutorial so its
  // overlay never floats over a different route.
  useEffect(() => {
    if (!active || activePlacement === 'window' || onWorkspace) return;
    const timer = window.setTimeout(() => finish('dismissed'), 0);
    return () => window.clearTimeout(timer);
  }, [active, activePlacement, finish, onWorkspace]);

  // A page tutorial ends when its page closes (Esc or × on Settings).
  const activeRoute = activeTutorial ? findCatalogEntry(activeTutorial.id)?.route : undefined;
  const offRoute = Boolean(activeRoute && !location.pathname.startsWith(activeRoute));
  useEffect(() => {
    if (!active || !offRoute) return;
    const timer = window.setTimeout(() => finish('dismissed'), 0);
    return () => window.clearTimeout(timer);
  }, [active, finish, offRoute]);

  // Closing a detached Settings window remounts the app; the guide it hosted
  // still counts as dismissed.
  const activeIdRef = useRef<TutorialId | undefined>(undefined);
  const activeId = active ? activeTutorial?.id : undefined;
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(
    () => () => {
      const id = activeIdRef.current;
      if (id) recordTutorialOutcome(id, 'dismissed');
    },
    [],
  );

  const holdPrompts = active || Boolean(pending) || deciding;
  const controls = useMemo(
    () => ({
      record,
      active,
      activeId: activeTutorial?.id,
      holdPrompts,
      start,
      intercept,
      offer,
      setAutoStart,
    }),
    [active, activeTutorial?.id, holdPrompts, intercept, offer, record, setAutoStart, start],
  );

  return (
    <SchoolContext.Provider value={controls}>
      {children}
      {active && activeTutorial ? (
        <Suspense fallback={null}>
          <SchoolSession
            index={index}
            onFinish={finish}
            onIndex={setIndex}
            onPlacementChange={setActivePlacement}
            tutorial={activeTutorial}
          />
        </Suspense>
      ) : null}
    </SchoolContext.Provider>
  );
}

/**
 * Offers `basics` once on a fresh install: no prior app data on this device
 * (`install === 'new'`) and zero conversations on the connected service,
 * independent of the `autoStart` switch.
 */
function useFirstRunStart(offerBasics: () => void, decided: () => void, busy: boolean) {
  const { credentialsReady, managedConnection, managedConnectionReady, settings } =
    useConnectionSettings();
  const repository = useRepository();
  const location = useLocation();
  const onWorkspace = location.pathname.startsWith('/workspaces/');
  const checked = useRef(false);

  useEffect(() => {
    if (checked.current || busy || !credentialsReady || !onWorkspace) return;
    checked.current = true;
    if (
      firstRunStep(readSchoolRecord()) !== 'check-service' ||
      startedWithMessage({ settings, managedConnection, managedConnectionReady })
    ) {
      decided();
      return;
    }
    repository
      .sessionPage({ kinds: PRIMARY_SESSION_KINDS, limit: 1 })
      .then((page) => {
        if (page.sessions.length > 0) markExistingInstall();
        else if (firstRunStep(readSchoolRecord()) === 'check-service') offerBasics();
      })
      .catch(() => undefined)
      .finally(decided);
  }, [
    busy,
    credentialsReady,
    decided,
    managedConnection,
    managedConnectionReady,
    offerBasics,
    onWorkspace,
    repository,
    settings,
  ]);
}
