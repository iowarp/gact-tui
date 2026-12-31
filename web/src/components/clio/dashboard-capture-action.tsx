import { useContext, useMemo } from 'react';
import { CameraIcon } from 'lucide-react';
import { A2uiRegionCaptureContext } from '@/lib/a2ui/region-capture-context';
import type { CaptureTarget } from '@clio/view-kit/a2ui/host';
import { useFileViewerActions } from '@clio/view-kit/a2ui/file-viewer-action-context';
import { t } from '@lingui/core/macro';

/**
 * The frame's … menu row that captures the whole displayed dashboard, with
 * labelled regions, for the conversation: what the dashboard's own toolbar did
 * before the file frame carried its title and exports. The bar itself keeps
 * only Render, Definition and Lineage, as the dashboard frame spec draws it.
 */
export function DashboardCaptureAction({
  target,
  title,
  reference,
}: {
  target: HTMLElement | null;
  title: string;
  reference: CaptureTarget['reference'];
}) {
  const capture = useContext(A2uiRegionCaptureContext);
  const allowed = capture?.allowed ?? false;
  const start = capture?.start;
  const actions = useMemo(
    () =>
      start
        ? [
            {
              label: t`Mark regions across the dashboard`,
              description: allowed
                ? t`Mark regions anywhere on the displayed dashboard, across its charts and views`
                : t`Choose a model that accepts images to capture a region`,
              icon: CameraIcon,
              disabled: !allowed || !target,
              onSelect: () => {
                if (target) start({ element: target, title, componentId: 'root', reference });
              },
            },
          ]
        : [],
    [allowed, start, target, title, reference],
  );
  useFileViewerActions(actions);
  return null;
}
