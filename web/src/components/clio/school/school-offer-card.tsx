import { useMemo } from 'react';
import { ConnectorOfferResponse } from '@/components/clio/connector-offer-response';
import { tourAnchor } from '@/lib/school/anchors';
import { schoolOfferInteraction } from '@/lib/school/tutorials/data/offer';
import { t } from '@lingui/core/macro';

/**
 * The "Bring in tools" step's example: the real offer card the agent shows when
 * a request needs a connector, fed by the practice transport. Inert so nothing
 * on it submits or leaks out of the tutorial.
 */
export function SchoolOfferCard({ className }: { className?: string }) {
  const interaction = useMemo(() => schoolOfferInteraction(), []);
  return (
    <div
      aria-label={t`Example offer`}
      className={className}
      data-slot="tour-offer"
      role="group"
      {...tourAnchor('connector-offer')}
    >
      <div inert>
        <ConnectorOfferResponse interaction={interaction} onResponse={() => Promise.resolve()} />
      </div>
    </div>
  );
}
