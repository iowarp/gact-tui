import type { ReactNode } from 'react';
import { DesktopHostContext, type DesktopHost } from './desktop-host-context';

export function DesktopHostProvider({
  host,
  children,
}: {
  host: DesktopHost;
  children: ReactNode;
}) {
  return <DesktopHostContext.Provider value={host}>{children}</DesktopHostContext.Provider>;
}
