import type { ReactNode } from 'react';
import { useState } from 'react';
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

/** The view's plugin was trusted where a sandbox held its code, and there is none now. */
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
            {t`This computer has no sandbox that can confine it now. If you allow it, its code can read and change anything you can, your keys and ${agent}’s own files included, and go online anywhere.`}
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

/** What the view's plugin needs the person's word for on this computer. */
export function AccessAsk(props: {
  question: ViewAccessRequested;
  onAnswer: (allow: boolean) => Promise<void>;
}) {
  const { capability, file } = props.question;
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
