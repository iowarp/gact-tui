import type { PluginSignIn } from '@clio/core/v3';
import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { Input } from '@clio/view-kit/react/input';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { cn } from '@clio/view-kit/react/cn';
import { vocab } from '@/lib/brand-vocabulary';
import { keyGoesTo, signInName } from '@/lib/plugin-keys';
import type { PluginKeys, PluginName } from '@/hooks/use-plugin-keys';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

const LINK =
  'w-fit rounded-xs text-xs text-muted-foreground underline underline-offset-3 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50';

/** Opens the page of a plugin in Settings, where its sign-ins and settings are. */
export function PluginPageLink({ marketplace, plugin }: PluginName) {
  const { search } = useLocation();
  return (
    <Link
      className={LINK}
      state={{ selectPluginRef: `${marketplace}/${plugin}` }}
      to={{ pathname: '/settings/plugins', search }}
    >
      {t`Open the plugin's page`}
    </Link>
  );
}

/** The connections that are model providers; the others are under Data sources. */
const PROVIDERS = new Set(['argonne', 'anthropic', 'openai', 'gemini', 'openrouter', 'mercury']);

/** Opens the place in Settings where the person signs in to a connection. */
export function ConnectionLink({ signIn }: { signIn: PluginSignIn }) {
  const { search } = useLocation();
  const page = PROVIDERS.has(signIn.connection ?? '') ? 'providers' : 'data-sources';
  return (
    <Link className={LINK} to={{ pathname: `/settings/${page}`, search }}>
      {t`Sign in to ${ph({ connection: signInName(signIn) })} in Settings`}
    </Link>
  );
}

/**
 * The field of one key: its name and where to get it, in the author's words. It is masked until
 * the person asks to see what they typed.
 */
export function KeyField({
  signIn,
  value,
  onChange,
  onEnter,
  disabled,
  placeholder,
  error,
  note,
  children,
  className,
}: {
  signIn: PluginSignIn;
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  disabled?: boolean;
  placeholder?: string;
  error?: Error | null;
  /** What to know before typing it. */
  note?: ReactNode;
  /** Buttons beside the field. */
  children?: ReactNode;
  className?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const label = signIn.title || signIn.name;
  return (
    <div className={cn('grid min-w-0 gap-1', className)} data-slot="plugin-key">
      <label className="text-xs font-medium" htmlFor={id}>
        {label}
      </label>
      {signIn.description ? (
        <span className="break-words text-xs text-muted-foreground" id={`${id}-hint`}>
          {signIn.description}
        </span>
      ) : null}
      <div className="flex min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            aria-describedby={signIn.description ? `${id}-hint` : undefined}
            autoComplete="new-password"
            className="h-8 min-w-0 pr-8"
            disabled={disabled}
            id={id}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !onEnter) return;
              event.preventDefault();
              event.stopPropagation();
              onEnter();
            }}
            placeholder={placeholder}
            spellCheck={false}
            type={shown ? 'text' : 'password'}
            value={value}
          />
          <IconButton
            aria-pressed={shown}
            className="absolute top-1/2 right-0.5 -translate-y-1/2"
            disabled={disabled}
            icon={shown ? <EyeOffIcon /> : <EyeIcon />}
            label={shown ? t`Hide ${label}` : t`Show ${label}`}
            onClick={() => setShown((value) => !value)}
            size="sm"
          />
        </div>
        {children}
      </div>
      {note ? <div className="text-xs text-muted-foreground">{note}</div> : null}
      {error ? (
        <div className="text-xs text-destructive" role="alert">
          <p>{t`${label} could not be saved. Check that it is one line of text, and try again.`}</p>
          <TechnicalDetails title={t`Technical details`}>
            <p className="break-words">{error.message}</p>
          </TechnicalDetails>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The fields for the keys a plugin lacks, on a question whether to use it. They may stay empty:
 * the person's answer saves what they typed.
 */
export function PluginKeyFields({
  signIns,
  keys,
  title,
  disabled,
  onEnter,
}: {
  signIns: readonly PluginSignIn[];
  keys: PluginKeys;
  /** The plugin's name. */
  title: string;
  disabled?: boolean;
  onEnter?: () => void;
}) {
  if (!signIns.length) return null;
  return (
    <div className="grid min-w-0 gap-3" data-slot="plugin-keys">
      {signIns.map((signIn, index) =>
        signIn.connection ? (
          <div className="grid gap-0.5 text-xs text-muted-foreground" key={signIn.name}>
            <span>
              {t`It uses your connection to ${ph({ connection: signInName(signIn) })}, and you are not signed in.`}
            </span>
            <ConnectionLink signIn={signIn} />
          </div>
        ) : (
          <KeyField
            disabled={disabled || keys.saving}
            error={index === 0 ? keys.error : null}
            key={signIn.name}
            note={
              <>
                {signIn.servers.length
                  ? t`You can leave it empty. Its tool server does not start until you give it on the plugin's page.`
                  : t`Later is fine: leave it empty, and ${agent} asks when ${ph({ plugin: title })} needs it.`}{' '}
                {keyGoesTo(signIn)}
              </>
            }
            onChange={(value) => keys.set(signIn.name, value)}
            onEnter={onEnter}
            signIn={signIn}
            value={keys.values[signIn.name] ?? ''}
          />
        ),
      )}
    </div>
  );
}
