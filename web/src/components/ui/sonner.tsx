import { useEffect } from 'react';
import { useMediaQuery } from '@/hooks/use-media-query';
import { useTheme } from '@/providers/appearance-provider';
import { Toaster as Sonner, toast, type ToasterProps } from 'sonner';
import { CheckIcon, CircleAlertIcon, Loader2Icon, TriangleAlertIcon } from 'lucide-react';
import { CloseIcon, InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { t } from '@lingui/core/macro';

/**
 * Toasts sit in the bottom-right corner on desktop so they never cover the
 * top page header or the workbench panel header. When a conversation is
 * showing (`composerClearance`), they lift clear of the composer's Send button
 * at medium widths. On a phone (Sonner's 600px breakpoint, where they span the
 * width) they drop in from the top instead: the composer sits anywhere from
 * mid-screen (a new conversation's welcome) to the bottom edge with the
 * keyboard below it, and a stack of full-width toasts there covered the very
 * draft a "Message was not sent" toast says is kept. `expand` lays several
 * toasts out one under another instead of the collapsed deck.
 */
const TOAST_OFFSET = { bottom: 16, right: 16 } as const;
const TOAST_COMPOSER_OFFSET = { bottom: 112, right: 16 } as const;
const TOAST_PHONE_OFFSET = { top: 12, left: 12, right: 12 } as const;
const PHONE_QUERY = '(max-width: 600px)';
const VISIBLE_TOASTS = 3;
const TOAST_GAP = 10;
/** The spec's lifetime: gone after five seconds, kept while hovered. */
const TOAST_DURATION = 5000;

const ICON = 'size-[15px] shrink-0';

/*
 * One row per toast, as the spec's `.xt`: icon, the line, one ghost action,
 * then close. Sonner runs unstyled so only these classes draw it; its own CSS
 * keeps positioning, stacking and swipe. The close button renders first in
 * Sonner's DOM, so `order-last` moves it to the end of the row.
 */
const TOAST_CLASSES = {
  toast:
    'cn-toast flex w-[var(--width)] min-h-[42px] items-center gap-2.5 rounded-[10px] border border-border bg-popover py-2 pr-1.5 pl-3 text-menu text-popover-foreground shadow-[0_10px_28px_color-mix(in_oklab,var(--shadow-color)_40%,transparent)] dark:shadow-[0_10px_28px_color-mix(in_oklab,var(--shadow-color)_75%,transparent)]',
  // Sonner centres its loader absolutely; `relative` keeps it in the icon slot.
  // The text starts 11px down with an 18px first line (42px for one line, as
  // the spec), so the icon sits on the title's first line however many follow.
  icon: 'relative mt-[4.5px] flex size-[15px] shrink-0 items-center justify-center self-start text-primary',
  content: 'flex min-w-0 flex-1 flex-col gap-0.5 py-[3px]',
  title: 'leading-4.5 text-foreground whitespace-normal [overflow-wrap:anywhere]',
  description:
    'text-label leading-4 !text-muted-foreground whitespace-normal [overflow-wrap:anywhere]',
  actionButton:
    'inline-flex h-[26px] shrink-0 items-center rounded-[7px] border border-border px-2 font-medium text-menu leading-none whitespace-nowrap text-foreground/85 outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
  cancelButton:
    'inline-flex h-[26px] shrink-0 items-center rounded-[7px] px-2 font-medium text-menu leading-none whitespace-nowrap text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
  closeButton:
    'order-last grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring',
  error: '[&_[data-icon]]:text-destructive',
  info: '[&_[data-icon]]:text-info',
  warning: '[&_[data-icon]]:text-warning',
  loading: '[&_[data-icon]]:text-muted-foreground',
} satisfies NonNullable<ToasterProps['toastOptions']>['classNames'];

const Toaster = ({
  composerClearance = false,
  toastOptions,
  ...props
}: ToasterProps & { composerClearance?: boolean }) => {
  const { resolvedTheme } = useTheme();
  const phone = useMediaQuery(PHONE_QUERY);

  return (
    <Sonner
      theme={resolvedTheme.dark ? 'dark' : 'light'}
      className="toaster group"
      // The library's default names the region in English ("Notifications alt+T").
      containerAriaLabel={t`Notifications`}
      position={phone ? 'top-center' : 'bottom-right'}
      offset={composerClearance ? TOAST_COMPOSER_OFFSET : TOAST_OFFSET}
      mobileOffset={TOAST_PHONE_OFFSET}
      visibleToasts={VISIBLE_TOASTS}
      gap={TOAST_GAP}
      duration={TOAST_DURATION}
      expand
      closeButton
      icons={{
        success: <CheckIcon className={ICON} />,
        info: <InfoIcon className={ICON} />,
        warning: <TriangleAlertIcon className={ICON} />,
        error: <CircleAlertIcon className={ICON} />,
        loading: <Loader2Icon className={`${ICON} motion-safe:animate-spin`} />,
        close: <CloseIcon className={ICON} />,
      }}
      style={
        {
          // Sonner's dark theme paints its close button from these; keep it a ghost icon.
          '--normal-bg': 'transparent',
          '--normal-bg-hover': 'var(--hover)',
          '--normal-border': 'transparent',
          '--normal-border-hover': 'transparent',
          '--normal-text': 'var(--muted-foreground)',
        } as React.CSSProperties
      }
      toastOptions={{
        // The library's default close label is English ("Close toast").
        closeButtonAriaLabel: t`Close notification`,
        ...toastOptions,
        unstyled: true,
        classNames: { ...TOAST_CLASSES, ...toastOptions?.classNames },
      }}
      {...props}
    />
  );
};

/**
 * Plain localized toast description with raw technical text tucked behind an
 * expandable Details disclosure so validation or transport strings never leak
 * into primary user copy.
 */
function ToastDetailsDescription({ description, detail }: { description: string; detail: string }) {
  return (
    <div className="flex flex-col gap-1">
      <p>{description}</p>
      <details className="text-caption">
        <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
          {t`Details`}
        </summary>
        <p className="mt-1 font-mono text-caption text-muted-foreground [overflow-wrap:anywhere]">
          {detail}
        </p>
      </details>
    </div>
  );
}

/**
 * A dialog takes over from the notices shown before it opened: a toast left
 * over from the action that led here would otherwise sit on the dialog's
 * title or actions. Toasts raised while the dialog is open still show.
 */
/* Render it inside the dialog's content, which mounts only while it is open. */
function DismissToastsOnOpen() {
  useEffect(() => {
    toast.dismiss();
  }, []);
  return null;
}

export { DismissToastsOnOpen, ToastDetailsDescription, Toaster };
