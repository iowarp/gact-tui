import globusMarkDark from '../../../../branding/provider-logos/globus-mark-dark.png';
import globusMarkLight from '../../../../branding/provider-logos/globus-mark-light.png';
import driveLogo from '../../../../branding/provider-logos/google-drive.png';
import githubBlack from '../../../../branding/provider-logos/github-black.svg';
import githubWhite from '../../../../branding/provider-logos/github-white.svg';
import obsidianLogo from '../../../../branding/provider-logos/obsidian.svg';
import ndpMarkLight from '../../../../branding/provider-logos/ndp-mark-light.png';
import ndpMarkDark from '../../../../branding/provider-logos/ndp-mark-dark.png';
import type { SourceProviderId } from '@clio/core/v3';
import type { AriaAttributes } from 'react';
import { FolderIcon, TerminalIcon } from 'lucide-react';
import { cn } from '@clio/view-kit/react/cn';

function S3BucketGlyph({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('size-4 shrink-0', className)}
    >
      <ellipse cx="12" cy="6" rx="8" ry="2.5" />
      <path d="M4 6l1.6 12.2a6.4 2 0 0 0 12.8 0L20 6" />
    </svg>
  );
}

/** Square NDP bridge emblem for icon slots such as workbench tabs. */
export function NdpMarkIcon({
  className,
  'aria-hidden': ariaHidden,
}: {
  'aria-hidden'?: AriaAttributes['aria-hidden'];
  className?: string;
}) {
  return (
    <span
      aria-hidden={ariaHidden}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
    >
      <img alt="" src={ndpMarkLight} className="size-full object-contain dark:hidden" />
      <img alt="" src={ndpMarkDark} className="hidden size-full object-contain dark:block" />
    </span>
  );
}

/** Original square provider marks; protocol-based sources use the shared system glyphs. */
export function SourceProviderLogo({
  provider,
  size = 'row',
}: {
  provider: SourceProviderId;
  /**
   * `icon` fits a 16px dense list slot without a frame;
   * `md` fits a 20px two-line row slot (source picker, Settings → Data sources) without a frame;
   * `card` fits inside a 36px `ConnectCard` icon badge without an extra frame;
   * `row` and `detail` wrap the square mark in a square framed surface.
   */
  size?: 'row' | 'detail' | 'icon' | 'md' | 'card';
}) {
  const { frame, mark, glyph } = {
    icon: { frame: 'size-4', mark: 'size-4', glyph: 'size-4' },
    md: { frame: 'size-5', mark: 'size-5', glyph: 'size-5' },
    card: { frame: 'size-7', mark: 'size-6', glyph: 'size-5' },
    row: { frame: 'size-9 rounded-md border bg-muted/20', mark: 'size-6', glyph: 'size-5' },
    detail: {
      frame: 'size-20 rounded-md border bg-muted/20 p-2',
      mark: 'size-14',
      glyph: 'size-10',
    },
  }[size];
  return (
    <span className={cn('flex shrink-0 items-center justify-center', frame)}>
      {provider === 'google_drive' ? (
        <img alt="" src={driveLogo} className={cn('object-contain', mark)} />
      ) : provider === 'globus' ? (
        <>
          <img alt="" src={globusMarkLight} className={cn('object-contain dark:hidden', mark)} />
          <img
            alt=""
            src={globusMarkDark}
            className={cn('hidden object-contain dark:block', mark)}
          />
        </>
      ) : provider === 'github' ? (
        <>
          <img alt="" src={githubBlack} className={cn('object-contain dark:hidden', mark)} />
          <img alt="" src={githubWhite} className={cn('hidden object-contain dark:block', mark)} />
        </>
      ) : provider === 'obsidian' ? (
        <img alt="" src={obsidianLogo} className={cn('object-contain', mark)} />
      ) : provider === 'ndp' ? (
        <>
          <img alt="" src={ndpMarkLight} className={cn('object-contain dark:hidden', mark)} />
          <img alt="" src={ndpMarkDark} className={cn('hidden object-contain dark:block', mark)} />
        </>
      ) : provider === 's3' ? (
        <S3BucketGlyph className={glyph} />
      ) : provider === 'sftp' ? (
        <TerminalIcon aria-hidden="true" className={glyph} />
      ) : (
        <FolderIcon aria-hidden="true" className={glyph} />
      )}
    </span>
  );
}
