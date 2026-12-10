import globusDark from '../../../../branding/provider-logos/globus-dark.png';
import globusLight from '../../../../branding/provider-logos/globus-light.png';
import globusMarkDark from '../../../../branding/provider-logos/globus-mark-dark.png';
import globusMarkLight from '../../../../branding/provider-logos/globus-mark-light.png';
import driveLogo from '../../../../branding/provider-logos/google-drive.png';
import githubBlack from '../../../../branding/provider-logos/github-black.svg';
import githubWhite from '../../../../branding/provider-logos/github-white.svg';
import obsidianLogo from '../../../../branding/provider-logos/obsidian.svg';
import ndpLight from '../../../../branding/provider-logos/ndp-light.png';
import ndpDark from '../../../../branding/provider-logos/ndp-dark.png';
import type { SourceProviderId } from '@clio/core/v3';
import { FolderIcon, TerminalIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { sourceProviderUsesWordmark } from './source-provider-wordmark';
import { SourceProviderGlyph } from './source-form-parts';

/** Original provider artwork; protocol-based sources use the shared system glyphs. */
export function SourceProviderLogo({
  provider,
  size = 'row',
}: {
  provider: SourceProviderId;
  /**
   * `icon` fits the 15px glyph slot of a list row, without a frame;
   * `card` fits inside a 36px `ConnectCard` icon badge without an extra frame.
   * Globus and NDP draw their wordmark at `SOURCE_WORDMARK_WIDTH` in `icon` mode.
   */
  size?: 'row' | 'detail' | 'icon' | 'card';
}) {
  const detail = size === 'detail';
  const icon = size === 'icon';
  const card = size === 'card';
  const { mark, wordmark, glyph } = {
    row: { mark: 'size-7', wordmark: 'w-14', glyph: 'size-5' },
    detail: { mark: 'size-14', wordmark: 'w-full', glyph: 'size-10' },
    icon: { mark: 'size-[15px]', wordmark: 'w-14', glyph: 'size-[15px]' },
    card: { mark: 'size-6', wordmark: 'max-w-7 max-h-5', glyph: 'size-5' },
  }[size];
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center',
        card
          ? 'size-7'
          : icon
            ? sourceProviderUsesWordmark(provider)
              ? 'w-14'
              : 'size-[15px]'
            : 'rounded-md border bg-muted/20',
        detail && 'h-20 w-48 max-w-[40%] p-2',
        size === 'row' && 'h-9 w-16',
      )}
    >
      {provider === 'google_drive' ? (
        <img alt="" src={driveLogo} className={cn('object-contain', mark)} />
      ) : provider === 'globus' ? (
        card || icon ? (
          <>
            <img alt="" src={globusMarkLight} className={cn('object-contain dark:hidden', mark)} />
            <img
              alt=""
              src={globusMarkDark}
              className={cn('hidden object-contain dark:block', mark)}
            />
          </>
        ) : (
          <>
            <img alt="" src={globusLight} className={cn('object-contain dark:hidden', wordmark)} />
            <img
              alt=""
              src={globusDark}
              className={cn('hidden object-contain dark:block', wordmark)}
            />
          </>
        )
      ) : provider === 'github' ? (
        <>
          <img alt="" src={githubBlack} className={cn('object-contain dark:hidden', mark)} />
          <img alt="" src={githubWhite} className={cn('hidden object-contain dark:block', mark)} />
        </>
      ) : provider === 'obsidian' ? (
        <img alt="" src={obsidianLogo} className={cn('object-contain', mark)} />
      ) : provider === 'ndp' ? (
        <>
          <img alt="" src={ndpLight} className={cn('object-contain dark:hidden', wordmark)} />
          <img alt="" src={ndpDark} className={cn('hidden object-contain dark:block', wordmark)} />
        </>
      ) : provider === 's3' ? (
        <SourceProviderGlyph provider="s3" className={glyph} />
      ) : provider === 'sftp' ? (
        <TerminalIcon aria-hidden="true" className={glyph} />
      ) : (
        <FolderIcon aria-hidden="true" className={glyph} />
      )}
    </span>
  );
}
