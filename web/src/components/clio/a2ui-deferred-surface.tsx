import type { A2UIActionLifecycle, A2UISurface } from '@clio/core/v3';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { PROTOCOL } from '@/lib/brand-vocabulary';
import { lazyExport } from '@/lib/lazy-export';
import { tourAnchor } from '@/lib/school/anchors';
import { ph, t } from '@lingui/core/macro';
import { useSuspendedA2uiViewer } from './a2ui-suspended-viewer';
import { A2uiViewerLease, A2uiViewerLeaseContext } from './a2ui-viewer-lease';
import { useQuestionAnswer } from './question-answer-context';

const ClioA2UISurface = lazyExport(() => import('./a2ui-surface'), 'ClioA2UISurface', <Skeleton aria-busy="true" className="h-24 rounded-lg" />);

export function DeferredA2UISurfaceBody({
  actionLifecycle,
  surface,
}: {
  actionLifecycle?: A2UIActionLifecycle;
  surface: A2UISurface;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const target = useQuestionAnswer()?.surfaceTarget;
  const targeted = target?.sessionId === surface.session_id && target.surfaceId === surface.id;
  const [nearViewport, setNearViewport] = useState(true);
  const [reservedHeight, setReservedHeight] = useState(1);
  const [hasInteracted, setHasInteracted] = useState(false);
  const live = ['creating', 'updating', 'pending_action'].includes(surface.state);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || live || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }
    const updateProximity = (intersecting = false) => {
      const rect = host.getBoundingClientRect();
      setNearViewport(intersecting || (rect.top < window.innerHeight + 800 && rect.bottom > -800));
    };
    const observer = new IntersectionObserver(
      ([entry]) => updateProximity(entry?.isIntersecting ?? false),
      { rootMargin: '800px 0px' },
    );
    observer.observe(host);
    updateProximity();
    const onScroll = () => updateProximity();
    window.addEventListener('scroll', onScroll, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [live, surface.id]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !nearViewport || typeof ResizeObserver === 'undefined') return;
    const rememberHeight = () => {
      const height = Math.ceil(host.getBoundingClientRect().height);
      if (height > 1) setReservedHeight(height);
    };
    rememberHeight();
    const observer = new ResizeObserver(rememberHeight);
    observer.observe(host);
    return () => observer.disconnect();
  }, [nearViewport]);

  const suspended = !(live || nearViewport || hasInteracted || targeted);
  const [lease] = useState(() => new A2uiViewerLease());
  const [captureMounts, setCaptureMounts] = useState(0);
  const mountForCapture = useCallback(
    (mounted: boolean) => setCaptureMounts((count) => Math.max(0, count + (mounted ? 1 : -1))),
    [],
  );
  useSuspendedA2uiViewer(hostRef, surface, lease, suspended, mountForCapture);
  const leaseContext = useMemo(() => ({ lease, suspended }), [lease, suspended]);
  const captureMounted = suspended && captureMounts > 0;
  const renderSurface = !suspended || captureMounted;
  return (
    <div
      aria-label={suspended ? t`${ph({ a2ui: PROTOCOL.a2ui })} surface` : undefined}
      className="min-w-0 max-w-full"
      data-a2ui-viewport={captureMounted ? 'capture' : suspended ? 'deferred' : 'mounted'}
      inert={captureMounted}
      {...tourAnchor('interactive-surface')}
      onFocusCapture={() => setHasInteracted(true)}
      onPointerDownCapture={() => setHasInteracted(true)}
      ref={hostRef}
      role={suspended ? 'group' : undefined}
      style={
        captureMounted
          ? { height: reservedHeight, overflow: 'hidden' }
          : suspended
            ? { minHeight: reservedHeight }
            : undefined
      }
    >
      {renderSurface ? (
        <A2uiViewerLeaseContext.Provider value={leaseContext}>
          <ClioA2UISurface actionLifecycle={actionLifecycle} surface={surface} />
        </A2uiViewerLeaseContext.Provider>
      ) : null}
    </div>
  );
}
