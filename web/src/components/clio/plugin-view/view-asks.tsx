import type { ReactNode } from 'react';
import { useEffect, useEffectEvent, useState } from 'react';
import {
  CameraIcon,
  ExternalLinkIcon,
  FileSymlinkIcon,
  KeyRoundIcon,
  MessageSquareTextIcon,
  MicIcon,
  NetworkIcon,
  RadioTowerIcon,
  SendIcon,
  ShieldAlertIcon,
} from 'lucide-react';
import { SaveIcon } from '@clio/view-kit/react/icon-vocabulary';
import type {
  PageCapability,
  ViewAccessRequested,
  ViewHostRequested,
  ViewOpening,
} from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { vocab } from '@/lib/brand-vocabulary';
import { sentenceGap } from '@clio/view-kit/react/locale-format';
import { openLink } from '@/lib/open-link';
import { capabilityAskReason, capabilityAskTitle } from './capability-question';
import { usePluginKeys, usePluginSignIns } from '@/hooks/use-plugin-keys';
import { keyGoesTo, keyQuestionTitle, signInName } from '@/lib/plugin-keys';
import { ConnectionLink, KeyField, PluginPageLink } from '../plugin-key-field';
import { hostAskReasons, hostAskTitle, hostNeedsHttpsText, hostPlaceText } from './host-question';
import { linkedFileReason } from '@/lib/plugin-question';
import type { LinkQuestion } from './page-session';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/**
 * What a page needs the person's word for, above the page and outside it: the page cannot draw
 * here, and moving the frame down does not load it again.
 */
export function ViewAsk({
  icon,
  title,
  detail,
  children,
  below,
}: {
  icon: ReactNode;
  title: string;
  detail: ReactNode;
  children: ReactNode;
  /** What the question is about, over the whole width. */
  below?: ReactNode;
}) {
  return (
    <div
      aria-label={title}
      className="flex shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-card px-3 py-2.5"
      data-slot="view-ask"
      role="group"
    >
      <div className="flex min-w-56 flex-1 items-start gap-2" role="status">
        <span aria-hidden="true" className="mt-0.5 text-question [&_svg]:size-3.5">
          {icon}
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="text-menu font-medium break-words text-foreground">{title}</p>
          <div className="text-xs text-muted-foreground">{detail}</div>
        </div>
      </div>
      <div className="flex shrink-0 gap-1.5">{children}</div>
      {below ? <div className="min-w-0 basis-full">{below}</div> : null}
    </div>
  );
}

/** The yes and the no of a question the service waits on, and why an answer did not arrive. */
function useAnswer(send: (allow: boolean) => Promise<void>) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const answer = (allow: boolean) => {
    setPending(true);
    setFailure('');
    send(allow).catch((error: unknown) => {
      setPending(false);
      setFailure(error instanceof Error ? error.message : String(error));
    });
  };
  return {
    failed: failure ? (
      <p className="text-destructive" role="alert">
        {failure}
      </p>
    ) : null,
    buttons: (
      <>
        <Button disabled={pending} onClick={() => answer(false)} size="xs" variant="outline">
          {t`Don't allow`}
        </Button>
        <Button disabled={pending} onClick={() => answer(true)} size="xs">
          {t`Allow`}
        </Button>
      </>
    ),
  };
}

/** A host, a method or a sign-in that the view's plugin needs the person's word for. */
export function HostAsk({
  question,
  onAnswer,
}: {
  question: ViewHostRequested;
  onAnswer: (asked: ViewHostRequested, allow: boolean) => Promise<void>;
}) {
  const { failed, buttons } = useAnswer((allow) => onAnswer(question, allow));
  const { host, method, sign_in: signIn, title: view } = question;
  const plugin = question.plugin_title || question.plugin;
  return (
    <ViewAsk
      detail={
        <>
          <p>
            {hostAskReasons({ method, signIn, plugin, view }).join(sentenceGap())}
            {sentenceGap()}
            {hostPlaceText(question.place)}
          </p>
          {question.needs_https ? <p>{hostNeedsHttpsText()}</p> : null}
          <p>
            {method || signIn
              ? t`Your answer holds for the whole plugin.`
              : t`Your answer holds for the whole plugin. Allowing loads the view again.`}
          </p>
          {failed}
        </>
      }
      icon={signIn ? <KeyRoundIcon /> : <NetworkIcon />}
      title={hostAskTitle({ host, method, signIn, plugin })}
    >
      {buttons}
    </ViewAsk>
  );
}

/** The open file names another one, outside the workspace, that the plugin needs to read. */
function LinkedFileAsk({
  question,
  onAnswer,
}: {
  question: ViewAccessRequested;
  onAnswer: (allow: boolean) => Promise<void>;
}) {
  const { failed, buttons } = useAnswer(onAnswer);
  const plugin = question.plugin_title || question.plugin;
  return (
    <ViewAsk
      detail={
        <>
          <p className="font-mono text-meta break-all">{question.file}</p>
          <p>{linkedFileReason(plugin)}</p>
          {failed}
        </>
      }
      icon={<FileSymlinkIcon />}
      title={t`Let ${ph({ plugin })} read a file outside this workspace?`}
    >
      {buttons}
    </ViewAsk>
  );
}

/** The view's plugin was trusted where a sandbox held its code, and none holds all of it now. */
function OwnAccessAsk({
  question,
  onAnswer,
}: {
  question: ViewAccessRequested;
  onAnswer: (allow: boolean) => Promise<void>;
}) {
  const { failed, buttons } = useAnswer(onAnswer);
  const plugin = question.plugin_title || question.plugin;
  return (
    <ViewAsk
      detail={
        <>
          <p>
            {question.lacks === 'network'
              ? t`The sandbox on this computer keeps it from your keys and ${agent}’s records, but not off the network: its code can go online anywhere, past ${agent}.`
              : t`This computer has no sandbox that can confine it now.`}
          </p>
          <p>
            {t`If you allow it, its code may run without a sandbox too: it can then read and change anything you can, your keys and ${agent}’s own files included, and go online anywhere.`}
          </p>
          <p>
            {t`Your answer holds for the whole plugin. Without it, ${ph({ view: question.title })} cannot show what the plugin’s code reads.`}
          </p>
          {failed}
        </>
      }
      icon={<ShieldAlertIcon />}
      title={t`Run ${ph({ plugin })} with your own access?`}
    >
      {buttons}
    </ViewAsk>
  );
}

const CAPABILITY_ICONS = {
  live_connections: RadioTowerIcon,
  microphone: MicIcon,
  camera: CameraIcon,
  answer: MessageSquareTextIcon,
  thinking: MessageSquareTextIcon,
  send_messages: SendIcon,
  save_changes: SaveIcon,
};

/** The view's page wants to use something its plugin does not list. */
function CapabilityAsk({
  capability,
  question,
  onAnswer,
}: {
  capability: PageCapability;
  question: ViewAccessRequested;
  onAnswer: (allow: boolean) => Promise<void>;
}) {
  const { failed, buttons } = useAnswer(onAnswer);
  const plugin = question.plugin_title || question.plugin;
  const Icon = CAPABILITY_ICONS[capability];
  return (
    <ViewAsk
      detail={
        <>
          <p>{capabilityAskReason({ capability, plugin, view: question.title })}</p>
          <p>
            {capability === 'live_connections'
              ? t`Your answer holds for the whole plugin. Allowing loads the view again.`
              : t`Your answer holds for the whole plugin.`}
          </p>
          {failed}
        </>
      }
      icon={<Icon />}
      title={capabilityAskTitle({ capability, plugin })}
    >
      {buttons}
    </ViewAsk>
  );
}

/** A sign-in the view's plugin needs and the person has not given. */
export type ViewSignInAsked = ViewAccessRequested & {
  sign_in: NonNullable<ViewAccessRequested['sign_in']>;
};

/**
 * The view's plugin needs a key nobody gave yet. While its request waits, giving the key answers
 * it. After "Not now" the same field stays one press away (`later`), and the page asks nothing.
 */
export function SignInAsk({
  question,
  later = false,
  onAnswer,
  onGiven,
}: {
  question: ViewSignInAsked;
  /** The person said not now. */
  later?: boolean;
  onAnswer: (allow: boolean) => Promise<void>;
  /** The key was given after all. */
  onGiven: () => void;
}) {
  const { marketplace, plugin, sign_in: signIn } = question;
  const keys = usePluginKeys({ marketplace, plugin });
  const { data: now } = usePluginSignIns({ marketplace, plugin }, later);
  const [open, setOpen] = useState(!later);
  const [failure, setFailure] = useState('');
  const title = question.plugin_title || plugin;
  const value = keys.values[signIn.name] ?? '';
  const there = later && now?.some(({ name, state }) => name === signIn.name && state === 'ready');
  const given = useEffectEvent(onGiven);
  useEffect(() => {
    if (there) given(); // on the plugin's page, or for another view
  }, [there]);
  const answer = (allow: boolean) => {
    setFailure('');
    onAnswer(allow).catch((error: unknown) =>
      setFailure(error instanceof Error ? error.message : String(error)),
    );
  };
  // The service answers what waits as it keeps the key; one given later is told to the view here.
  const save = () => {
    if (value.trim())
      keys.save().then(
        () => later && onGiven(),
        () => undefined,
      ); // its field says why not
  };
  if (!open)
    return (
      <ViewAsk
        detail={<PluginPageLink marketplace={marketplace} plugin={plugin} />}
        icon={<KeyRoundIcon />}
        title={t`${ph({ plugin: title })} does not have your ${ph({ key: signInName(signIn) })} yet.`}
      >
        <Button onClick={() => setOpen(true)} size="xs">
          {t`Give it`}
        </Button>
      </ViewAsk>
    );
  return (
    <ViewAsk
      below={
        signIn.connection ? null : (
          <KeyField
            className="max-w-xl pl-5.5"
            disabled={keys.saving}
            error={keys.error}
            note={keyGoesTo(signIn)}
            onChange={(typed) => keys.set(signIn.name, typed)}
            onEnter={save}
            signIn={signIn}
            value={value}
          >
            <Button disabled={!value.trim() || keys.saving} onClick={save} size="sm">
              {t`Save and continue`}
            </Button>
          </KeyField>
        )
      }
      detail={
        <>
          {later ? null : (
            <p>{t`${ph({ view: question.title })} needs it to go on, and waits for you.`}</p>
          )}
          {signIn.connection ? (
            <ConnectionLink signIn={signIn} />
          ) : (
            <PluginPageLink marketplace={marketplace} plugin={plugin} />
          )}
          {failure ? (
            <p className="text-destructive" role="alert">
              {failure}
            </p>
          ) : null}
        </>
      }
      icon={<KeyRoundIcon />}
      title={keyQuestionTitle(title, signIn)}
    >
      <Button
        disabled={keys.saving}
        onClick={() => (later ? setOpen(false) : answer(false))}
        size="xs"
        variant="outline"
      >
        {t`Not now`}
      </Button>
      {signIn.connection ? (
        <Button onClick={() => (later ? onGiven() : answer(true))} size="xs">
          {t`Continue`}
        </Button>
      ) : null}
    </ViewAsk>
  );
}

/** What the view's plugin needs the person's word for on this computer. */
export function AccessAsk(props: {
  question: ViewAccessRequested;
  onAnswer: (allow: boolean) => Promise<void>;
}) {
  const { capability, file, sign_in: signIn } = props.question;
  if (signIn)
    return (
      <SignInAsk
        {...props}
        onGiven={() => undefined}
        question={{ ...props.question, sign_in: signIn }}
      />
    );
  if (capability) return <CapabilityAsk capability={capability} {...props} />;
  return file ? <LinkedFileAsk {...props} /> : <OwnAccessAsk {...props} />;
}

/** An address the page wants opened: shown whole, and opened by the person's click alone. */
export function LinkAsk({ opening, question }: { opening: ViewOpening; question: LinkQuestion }) {
  const { url, answer } = question;
  return (
    <ViewAsk
      detail={<p className="font-mono text-meta break-all">{url}</p>}
      icon={<ExternalLinkIcon />}
      title={t`${ph({ plugin: opening.plugin_title || opening.title })} wants to open a link`}
    >
      <Button onClick={() => answer(false)} size="xs" variant="outline">
        {t`Not now`}
      </Button>
      <Button
        onClick={() => {
          openLink(url);
          answer(true);
        }}
        size="xs"
      >
        {t`Open`}
      </Button>
    </ViewAsk>
  );
}
