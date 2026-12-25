import { WifiOffIcon } from 'lucide-react';
import { t } from '@lingui/core/macro';

function CancelPendingButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t`Cancel pending message`}
      className="rounded px-1.5 py-0.5 text-meta font-medium text-foreground/80 transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
    >
      {t`Cancel`}
    </button>
  );
}

/** The toolbar's one-line wait status before the submit square. */
export function ComposerToolbarStatus({
  connecting,
  held,
  loadingModels = false,
  offline = false,
  onCancelPending,
  preparing,
  sending = false,
  waitingForModel = false,
}: {
  connecting: boolean;
  held: boolean;
  /** The service is connected, a send is held, and model metadata is still loading. */
  loadingModels?: boolean;
  offline?: boolean;
  /** Cancels a held or arrival-queued send without clearing the draft. */
  onCancelPending?: () => void;
  preparing: boolean;
  /** The service hasn't yet taken a send that went out. */
  sending?: boolean;
  /** A first message typed while the service started waits for a model pick. */
  waitingForModel?: boolean;
}) {
  if (offline) {
    // The sidebar line already says the service can't be reached; the toolbar
    // only explains a held send. Never colour alone: icon and word together.
    if (!held) return null;
    return (
      <span className="flex shrink-0 items-center gap-1 px-1 text-meta whitespace-nowrap text-muted-foreground">
        <span
          className="flex items-center gap-1"
          role="status"
          data-hint={t`Sends when the service is reachable again. Your message stays here.`}
        >
          <WifiOffIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 @max-[440px]/composer:hidden"
          />
          <span className="@max-[440px]/composer:sr-only">{t`Sends when reconnected`}</span>
          <span aria-hidden="true" className="hidden @max-[440px]/composer:inline">
            {t`Waiting`}
          </span>
        </span>
        {onCancelPending ? <CancelPendingButton onClick={onCancelPending} /> : null}
      </span>
    );
  }
  const preparingViews = !connecting && !sending && preparing;
  const loadingModelList = !connecting && !sending && !preparing && loadingModels;
  const waitingModelView =
    !connecting && !sending && !preparing && !loadingModels && waitingForModel;
  const text = connecting
    ? held
      ? t`Sends when connected`
      : t`Connecting…`
    : sending
      ? t`Sending…`
      : preparing
        ? t`Preparing views…`
        : loadingModels
          ? t`Sends when models load`
          : waitingForModel
            ? t`Sends once you choose a model`
            : undefined;
  if (!text) return null;
  // A narrow composer keeps room for the model chip: the longer waits read shorter
  // there, with the full wording in the title and for screen readers.
  const short =
    held && connecting
      ? t`Connecting…`
      : preparingViews
        ? t`Preparing…`
        : loadingModelList
          ? t`Loading…`
          : waitingModelView
            ? t`Waiting`
            : undefined;
  return (
    <span className="flex shrink-0 items-center gap-1 px-1 text-meta whitespace-nowrap text-muted-foreground">
      <span role="status" data-hint={short ? text : undefined}>
        <span className={short ? '@max-[440px]/composer:sr-only' : undefined}>{text}</span>
        {short ? (
          <span aria-hidden="true" className="hidden @max-[440px]/composer:inline">
            {short}
          </span>
        ) : null}
      </span>
      {onCancelPending && !sending && (held || waitingForModel) ? (
        <CancelPendingButton onClick={onCancelPending} />
      ) : null}
    </span>
  );
}
