import { useEffect, useState } from 'react';

interface CachedObjectUrl {
  url: string;
  refs: number;
  timer?: ReturnType<typeof setTimeout>;
  bytes: Uint8Array;
  mediaType: string;
}

/**
 * Keep recently released blob URLs alive briefly so virtualized scroll
 * remounts reuse the same decoded URL without flashing a loading state.
 * Bounded so long sessions with thousands of images keep memory flat.
 */
const IDLE_REVOKE_DELAY_MS = 15_000;
const MAX_IDLE_OBJECT_URLS = 24;

const cacheByBytes = new WeakMap<Uint8Array, Map<string, CachedObjectUrl>>();
const idlePool = new Set<CachedObjectUrl>();

function blobSource(bytes: Uint8Array): BlobPart {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  return bytes.slice();
}

function revokeEntry(entry: CachedObjectUrl) {
  if (entry.timer !== undefined) {
    clearTimeout(entry.timer);
    entry.timer = undefined;
  }
  idlePool.delete(entry);
  const byType = cacheByBytes.get(entry.bytes);
  if (byType?.get(entry.mediaType) === entry) {
    byType.delete(entry.mediaType);
  }
  URL.revokeObjectURL(entry.url);
}

function evictOverflowIdle() {
  while (idlePool.size > MAX_IDLE_OBJECT_URLS) {
    const oldest = idlePool.values().next().value;
    if (!oldest) break;
    revokeEntry(oldest);
  }
}

function scheduleIdleRevoke(entry: CachedObjectUrl) {
  if (entry.refs > 0) return;
  idlePool.delete(entry);
  idlePool.add(entry);
  if (entry.timer !== undefined) clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    if (entry.refs === 0) revokeEntry(entry);
  }, IDLE_REVOKE_DELAY_MS);
  evictOverflowIdle();
}

function getOrCreateEntry(bytes: Uint8Array, mediaType: string): CachedObjectUrl {
  let byType = cacheByBytes.get(bytes);
  if (!byType) {
    byType = new Map();
    cacheByBytes.set(bytes, byType);
  }
  const existing = byType.get(mediaType);
  if (existing) {
    if (existing.timer !== undefined) {
      clearTimeout(existing.timer);
      existing.timer = undefined;
    }
    idlePool.delete(existing);
    return existing;
  }
  const entry: CachedObjectUrl = {
    url: URL.createObjectURL(new Blob([blobSource(bytes)], { type: mediaType })),
    refs: 0,
    bytes,
    mediaType,
  };
  byType.set(mediaType, entry);
  // If React discards this render without committing useEffect, still revoke it.
  scheduleIdleRevoke(entry);
  return entry;
}

/**
 * Owns a browser object URL cached across re-renders and virtualized scroll
 * remounts, and revokes it cleanly after unmount.
 */
export function useObjectUrl(bytes: Uint8Array | undefined, mediaType: string): string | undefined {
  const entry = bytes ? getOrCreateEntry(bytes, mediaType) : undefined;
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!bytes) return;
    const active = getOrCreateEntry(bytes, mediaType);
    active.refs += 1;
    if (entry && active.url !== entry.url) {
      // oxlint-disable-next-line react/set-state-in-effect -- sync after rare eviction between render and commit
      setVersion((value) => value + 1);
    }
    return () => {
      active.refs = Math.max(0, active.refs - 1);
      if (active.refs === 0) scheduleIdleRevoke(active);
    };
  }, [bytes, entry, mediaType]);

  return entry?.url;
}
