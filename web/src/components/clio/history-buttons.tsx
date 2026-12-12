import { ArrowLeftIcon, ArrowRightIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { HeaderIconButton } from '@/components/clio/primitives/icon-button';
import { t } from '@lingui/core/macro';

const FURTHEST_KEY = 'clio.history-furthest.v1';

/** The router's place in this tab's history. */
function historyIndex(): number {
  const state = window.history.state as { idx?: unknown } | null;
  return typeof state?.idx === 'number' ? state.idx : 0;
}

function storedFurthest(): number {
  const stored = Number(window.sessionStorage.getItem(FURTHEST_KEY));
  return Number.isFinite(stored) ? stored : 0;
}

/**
 * Where back and forward can go: a new page drops the pages ahead of it, as the
 * browser does, and moving through history keeps them.
 */
function useHistoryReach() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const [reach, setReach] = useState(() => ({
    key: location.key,
    index: historyIndex(),
    furthest: storedFurthest(),
  }));
  if (reach.key !== location.key) {
    const index = historyIndex();
    const furthest = navigationType === 'PUSH' ? index : Math.max(reach.furthest, index);
    setReach({ key: location.key, index, furthest });
  }
  useEffect(() => {
    window.sessionStorage.setItem(FURTHEST_KEY, String(reach.furthest));
  }, [reach.furthest]);
  return { canGoBack: reach.index > 0, canGoForward: reach.index < reach.furthest };
}

/** Back and forward through the pages this window has shown. */
export function HistoryButtons() {
  const { canGoBack, canGoForward } = useHistoryReach();
  return (
    <span className="flex shrink-0 items-center gap-0.5" data-slot="history-buttons">
      <HeaderIconButton
        disabledReason={canGoBack ? undefined : t`Nothing to go back to`}
        icon={<ArrowLeftIcon />}
        label={t`Back`}
        onClick={() => window.history.back()}
        shortcut="go-back"
      />
      <HeaderIconButton
        disabledReason={canGoForward ? undefined : t`Nothing to go forward to`}
        icon={<ArrowRightIcon />}
        label={t`Forward`}
        onClick={() => window.history.forward()}
        shortcut="go-forward"
      />
    </span>
  );
}
