import { useCallback, useState } from 'react';
import { useClioMenuRequest, type ClioMenuRequest } from '@/lib/clio-menu-request';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { inTauri } from '@/lib/transport/tauri-runtime';

/**
 * Open state shared by every machines menu: Alt+Space in a browser and a
 * request from another control (a chip, a settings link) open it on a view.
 */
export function useMachinesMenuState(covered?: () => boolean) {
  const [state, setState] = useState<{ open: boolean; request?: ClioMenuRequest; key: number }>({
    open: false,
    key: 0,
  });
  const show = useCallback((request: ClioMenuRequest = {}) => {
    setState((now) => ({ open: true, request, key: now.key + 1 }));
  }, []);
  const uncovered = () => !covered?.();
  useShortcut('app-menu', () => show(), { enabled: !inTauri(), when: uncovered });
  useClioMenuRequest(show, uncovered);
  return {
    open: state.open,
    request: state.request,
    requestKey: state.key,
    show,
    onOpenChange: (open: boolean) =>
      setState((now) => ({ ...now, open, request: open ? now.request : undefined })),
  };
}
