import { brand } from '@brand';
import type { CodeSessionRecord } from '@clio/core/v3';
import { hashKey, useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore, type ComponentProps, type CSSProperties } from 'react';
import { useParams } from 'react-router-dom';
import { queryKeys } from '@/lib/query-keys';
import { isSessionRunning } from '@/lib/session-state';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { ClioLogo } from './brand-mark/clio-mark';

/** Observe the stream's existing projection without opening a second stream or fetching a list. */
function CodeSessionLogo({
  sessionId,
  ...props
}: ComponentProps<typeof ClioLogo> & { sessionId: string }) {
  const { settings } = useConnectionSettings();
  const cache = useQueryClient().getQueryCache();
  const hash = hashKey(queryKeys.codeSessions(settings.endpoint));
  const subscribe = useCallback(
    (notify: () => void) =>
      cache.subscribe(({ query, type }) => {
        if (query.queryHash === hash && (type === 'updated' || type === 'removed')) notify();
      }),
    [cache, hash],
  );
  const working = useSyncExternalStore(subscribe, () =>
    cache
      .get<CodeSessionRecord[]>(hash)
      ?.state.data?.some((row) => row.id === sessionId && row.status === 'running'),
  );
  return <ClioLogo {...props} working={working} />;
}

/** A brand-supplied, theme-colored icon; legacy brands retain their logo/glyph. */
export function BrandIcon({
  className,
  label,
  working,
  mono = false,
}: {
  className?: string;
  label?: string;
  /** Override the open thread's activity for a mark with its own lifecycle. */
  working?: boolean;
  /** Line-icon slots take the brand's monochrome icon in the text color, when it has one. */
  mono?: boolean;
}) {
  const { sessionId, workspaceId } = useParams();
  const running = useLiveStore(({ entities }) => {
    if (!sessionId || !workspaceId || working !== undefined) return false;
    const session = entities.sessions[sessionId];
    if (session?.workspace_id !== workspaceId) return false;
    // A turn can start before the next session snapshot arrives.
    return Boolean(entities.active_turns[sessionId]) || isSessionRunning(session.state);
  });
  if (brand.drawnMark === 'clio' && !(mono && brand.iconSvg)) {
    if (working === undefined && sessionId && !workspaceId) {
      return <CodeSessionLogo className={className} label={label} sessionId={sessionId} />;
    }
    return <ClioLogo className={className} label={label} working={working ?? running} />;
  }
  const image =
    brand.logoImage ??
    (brand.logoSvg ? `data:image/svg+xml,${encodeURIComponent(brand.logoSvg)}` : null);
  if (brand.iconSvg) {
    const mask = `url("data:image/svg+xml,${encodeURIComponent(brand.iconSvg)}")`;
    const style: CSSProperties = {
      display: 'inline-block',
      backgroundColor: 'currentColor',
      maskImage: mask,
      WebkitMaskImage: mask,
      maskSize: 'contain',
      WebkitMaskSize: 'contain',
      maskRepeat: 'no-repeat',
      WebkitMaskRepeat: 'no-repeat',
      maskPosition: 'center',
      WebkitMaskPosition: 'center',
    };
    return (
      <span
        aria-hidden={label ? undefined : true}
        aria-label={label}
        className={className}
        role={label ? 'img' : undefined}
        style={style}
      />
    );
  }
  return image ? (
    <img
      alt={label ?? ''}
      className={className}
      draggable={false}
      src={image}
      style={{ objectFit: 'contain' }}
    />
  ) : (
    <span aria-hidden={label ? undefined : true} aria-label={label} className={className}>
      {brand.markGlyph}
    </span>
  );
}
