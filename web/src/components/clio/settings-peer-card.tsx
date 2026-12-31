import { Trans } from '@lingui/react/macro';
import {
  BotIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  KeyRoundIcon,
} from 'lucide-react';
import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatDateTime, formatList } from '@clio/view-kit/react/locale-format';
import {
  peerCardStanding,
  type PeerCard,
  type PeerCardSkill,
  type PeerCardStanding,
} from '@/lib/peer-card';
import { cn } from '@clio/view-kit/react/cn';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { Monogram } from './primitives/monogram';
import { TruncatedText } from './primitives/truncated-text';
import { useHasTruncatedText } from './primitives/use-has-truncated-text';
import { plural, t } from '@lingui/core/macro';

/** Skills shown before the rest is asked for; a card may have fifty. */
const FIRST_SKILLS = 6;
/** Up to this many skills, each shows several of its examples; past it, one. */
const FEW_SKILLS = 3;
const LINK =
  'rounded-sm text-accent-foreground underline decoration-accent-foreground/40 underline-offset-3 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring';
const QUIET_BUTTON =
  'w-fit rounded-sm text-left text-label text-accent-foreground underline-offset-3 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

/** Another party's words, as they are: a few lines, and the rest on request. */
export function CardText({
  text,
  lines,
  className,
}: {
  text: string;
  lines: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const cut = useHasTruncatedText(ref, expanded);
  return (
    <div className="grid min-w-0 gap-0.5" ref={ref}>
      <TruncatedText
        className={cn('block whitespace-pre-line [overflow-wrap:anywhere]', className)}
        dir="auto"
        expanded={expanded}
        lines={lines}
      >
        {text}
      </TruncatedText>
      {cut || expanded ? (
        <button
          aria-expanded={expanded}
          className={QUIET_BUTTON}
          onClick={() => setExpanded(!expanded)}
          type="button"
        >
          {expanded ? t`Show less` : t`Show more`}
        </button>
      ) : null}
    </div>
  );
}

/** Things a person would say to the agent, drawn as what they are: messages to it. */
function Examples({ skill, first }: { skill: PeerCardSkill; first: number }) {
  const [all, setAll] = useState(false);
  const { name, examples } = skill;
  const shown = all ? examples : examples.slice(0, first);
  const rest = examples.length - first;
  return (
    <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      <ul aria-label={t`Examples: ${name}`} className="contents">
        {shown.map((example, index) => (
          <li
            className="max-w-full min-w-0 rounded-[13px] rounded-bl-[3px] border border-border bg-popover px-2.5 py-[3px] text-foreground"
            data-slot="peer-card-example"
            key={`${index}:${example}`}
          >
            <CardText lines={2} text={t`“${example}”`} />
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <button
          aria-expanded={all}
          className={QUIET_BUTTON}
          onClick={() => setAll(!all)}
          type="button"
        >
          {all ? t`Show less` : plural(rest, { one: '# more example', other: '# more examples' })}
        </button>
      ) : null}
    </div>
  );
}

/** One thing the agent can do: its name, what it does, and how one asks for it. */
export function PeerCardSkillText({
  skill,
  examples = 1,
  isNew = false,
  children,
}: {
  skill: PeerCardSkill;
  /** Examples shown before the rest is asked for. */
  examples?: number;
  /** The words are new to the person: they lead, and what they were follows. */
  isNew?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <h5 className="font-medium text-foreground [overflow-wrap:anywhere]" dir="auto">
        {skill.name}
      </h5>
      {skill.description ? (
        <CardText
          className={isNew ? undefined : 'text-muted-foreground'}
          lines={2}
          text={skill.description}
        />
      ) : null}
      {children}
      {skill.examples.length ? <Examples first={examples} skill={skill} /> : null}
    </>
  );
}

function Skills({ skills }: { skills: readonly PeerCardSkill[] }) {
  const [all, setAll] = useState(false);
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const shown = all ? skills : skills.slice(0, FIRST_SKILLS);
  const few = skills.length <= FEW_SKILLS;
  return (
    <div className="grid min-w-0 gap-2.5 border-t border-border px-4 py-3.5">
      <h4 className="text-label font-normal text-muted-foreground" id={headingId}>
        {t`What you can ask it`}
      </h4>
      <ul
        aria-labelledby={headingId}
        className={cn('grid min-w-0', few ? 'gap-3.5' : '-mt-2 divide-y divide-border/70')}
        ref={listRef}
      >
        {shown.map((skill, index) => (
          <li
            className={cn('grid min-w-0 gap-0.5', !few && 'py-2.5')}
            data-slot="peer-card-skill"
            key={`${index}:${skill.id}`}
          >
            <PeerCardSkillText examples={few ? 3 : 1} skill={skill} />
          </li>
        ))}
      </ul>
      {skills.length > FIRST_SKILLS ? (
        <Button
          aria-expanded={all}
          className="w-full"
          onClick={() => {
            setAll(!all);
            if (all) listRef.current?.scrollIntoView({ block: 'nearest' });
          }}
          size="sm"
          type="button"
          variant="outline"
        >
          {all
            ? t`Show fewer skills`
            : plural(skills.length, { one: 'Show the # skill', other: 'Show all # skills' })}
        </Button>
      ) : null}
    </div>
  );
}

const STANDING = {
  ready: { icon: CheckIcon, className: 'bg-primary/10', iconClassName: 'text-primary' },
  token: { icon: KeyRoundIcon, className: 'bg-warning/12', iconClassName: 'text-warning' },
  blocked: {
    icon: CircleAlertIcon,
    className: 'bg-destructive/12',
    iconClassName: 'text-destructive',
  },
  unchecked: {
    icon: CircleDashedIcon,
    className: 'bg-muted',
    iconClassName: 'text-muted-foreground',
  },
} as const;

/** Whether the agent can be used, in words: the first thing to know after its name. */
export function PeerCardStandingLine({ standing }: { standing: PeerCardStanding }) {
  const { icon: Icon, className, iconClassName } = STANDING[standing.kind];
  return (
    <div
      className={cn('flex min-w-0 gap-2 px-4 py-2 text-pretty [overflow-wrap:anywhere]', className)}
      data-slot="peer-card-standing"
      data-standing={standing.kind}
      role={standing.kind === 'blocked' ? 'alert' : undefined}
    >
      <span aria-hidden="true" className="flex h-[1lh] shrink-0 items-center">
        <Icon className={cn('size-3.5', iconClassName)} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap gap-x-2">
          <span className="font-medium">{standing.title}</span>
          {standing.note ? <span className="text-muted-foreground">{standing.note}</span> : null}
        </p>
        {standing.reasons.map((reason) => (
          <p key={reason}>{reason}</p>
        ))}
        {standing.remedy ? <p className="mt-0.5 text-muted-foreground">{standing.remedy}</p> : null}
      </div>
    </div>
  );
}

/** Who provides the agent and its version, as one sentence. */
function Provenance({ card }: { card: PeerCard }) {
  const { organization, url } = card.provider;
  const { version } = card;
  const documentation = card.live?.documentationUrl;
  const name = organization || url;
  const provider = url ? (
    <ExternalLink className={LINK} href={url}>
      {name}
    </ExternalLink>
  ) : (
    <span dir="auto">{name}</span>
  );
  if (!name && !version && !documentation) return null;
  return (
    <p className="flex min-w-0 flex-wrap gap-x-3 text-label text-muted-foreground [overflow-wrap:anywhere]">
      {name && version ? (
        <span>
          <Trans>
            By {provider}, version {version}
          </Trans>
        </span>
      ) : name ? (
        <span>
          <Trans>By {provider}</Trans>
        </span>
      ) : version ? (
        <span>{t`Version ${version}`}</span>
      ) : null}
      {documentation ? (
        <ExternalLink className={LINK} href={documentation}>
          {t`Documentation`}
        </ExternalLink>
      ) : null}
    </p>
  );
}

function connectionFacts(card: PeerCard): KeyValueItem[] {
  const { live } = card;
  const items: KeyValueItem[] = [];
  if (card.fetchedAt)
    items.push({ label: t`Card read`, value: formatDateTime(card.fetchedAt), wrap: true });
  if (live) {
    if (live.protocol) {
      items.push(
        {
          label: t`Protocol`,
          // i18n-ignore: protocol names, identical in every language
          value: `A2A ${live.protocol.version} ${live.protocol.binding}`,
          mono: true,
          wrap: true,
        },
        { label: t`Work goes to`, value: live.protocol.url, mono: true, wrap: true },
      );
    } else if (live.offered.length)
      items.push({
        label: t`Connections offered`,
        value: formatList(live.offered),
        mono: true,
        wrap: true,
      });
    items.push({
      label: t({ message: 'Answers', context: 'verb: how an agent replies' }),
      value: live.streaming ? t`Bit by bit, while it works` : t`Once, when it is done`,
      wrap: true,
    });
    if (live.inputModes.length)
      items.push({ label: t`Takes`, value: formatList(live.inputModes), mono: true, wrap: true });
    if (live.outputModes.length)
      items.push({
        label: t`Returns`,
        value: formatList(live.outputModes),
        mono: true,
        wrap: true,
      });
    const reported = live.problems.map(({ message }) => message).filter(Boolean);
    if (reported.length)
      items.push({
        label: t`Service’s report`,
        value: <span className="whitespace-pre-line">{reported.join('\n')}</span>,
        wrap: true,
      });
  }
  if (card.skills.length)
    items.push({
      label: t`Skill ids and tags`,
      value: (
        <ul className="grid min-w-0 gap-1">
          {card.skills.map((skill, index) => (
            <li key={`${index}:${skill.id}`}>
              <span className="font-mono text-caption">{skill.id || skill.name}</span>
              {skill.tags.length ? (
                <span className="ml-2 text-muted-foreground">{formatList(skill.tags)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ),
      wrap: true,
    });
  return items;
}

/** What only a developer needs, behind one control, beside the quiet card actions. */
function CardFooter({ card, action }: { card: PeerCard; action?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const facts = connectionFacts(card);
  if (!facts.length && !action) return null;
  return (
    <Collapsible
      className="min-w-0 border-t border-border px-4 py-1.5"
      onOpenChange={setOpen}
      open={open}
    >
      <div className="flex min-h-7 min-w-0 flex-wrap items-center justify-between gap-x-3">
        {facts.length ? (
          <CollapsibleTrigger asChild>
            <button
              className="-ml-0.5 flex w-fit max-w-full items-center gap-1 rounded-sm text-left text-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              type="button"
            >
              <ChevronRightIcon
                aria-hidden="true"
                className={cn(
                  'size-3 shrink-0 transition-transform motion-reduce:transition-none',
                  open && 'rotate-90',
                )}
              />
              {t`Connection details`}
            </button>
          </CollapsibleTrigger>
        ) : null}
        {action}
      </div>
      <CollapsibleContent className="min-w-0 pt-1.5 pb-2">
        <div className="@container">
          <KeyValueGrid items={facts} variant="facts" />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Reads the agent's card again; quiet, since the card is what matters. */
export function PeerCardCheckButton({
  checking,
  first = false,
  onCheck,
}: {
  checking: boolean;
  /** No card was read yet. */
  first?: boolean;
  onCheck: () => void;
}) {
  return (
    <Button
      className="-mr-2 text-label font-normal text-muted-foreground"
      disabled={checking}
      onClick={onCheck}
      size="sm"
      type="button"
      variant="ghost"
    >
      <RefreshIcon aria-hidden="true" className="size-3" />
      {checking
        ? t`Checking…`
        : first
          ? t({ message: 'Check', context: 'verb: read an agent’s card' })
          : t`Check again`}
    </Button>
  );
}

/** An agent's card: who it is, whether it can be used, and what one can ask it. */
export function PeerCardView({
  card,
  standing = card.live ? peerCardStanding(card.live) : undefined,
  stale = false,
  notice,
  action,
  headingRef,
}: {
  card: PeerCard;
  /** Whether it can be used; a card read just now says so itself. */
  standing?: PeerCardStanding;
  /** The card of another address or token than the form has now. */
  stale?: boolean;
  /** What a check of a kept card found, over the card. */
  notice?: ReactNode;
  /** A quiet control at the end of the card. */
  action?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const unusable = standing?.kind === 'blocked';
  return (
    <section
      aria-label={t`Agent card`}
      className="my-3 grid min-w-0 gap-2.5 text-menu"
      data-slot="peer-card"
    >
      {stale ? (
        <p className="text-pretty" role="status">
          {t`The address or the token changed. Check it again to see its card.`}
        </p>
      ) : null}
      {notice}
      <div
        className={cn(
          'grid min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-xs',
          stale && 'opacity-45',
        )}
        data-slot="peer-card-body"
        inert={stale}
      >
        <div className="flex min-w-0 items-center gap-3 px-4 py-3.5">
          <Monogram
            className={cn(
              'size-10 self-start rounded-[11px] text-ui',
              unusable && 'bg-muted text-muted-foreground',
            )}
            fallback={<BotIcon className="size-5" />}
            name={card.name}
          />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <h3
              className="font-heading text-title font-semibold text-pretty outline-none [overflow-wrap:anywhere]"
              dir="auto"
              ref={headingRef}
              tabIndex={-1}
            >
              {card.name || t`An agent without a name`}
            </h3>
            <Provenance card={card} />
          </div>
        </div>
        {standing ? <PeerCardStandingLine standing={standing} /> : null}
        <div className="px-4 py-3.5">
          {card.description ? (
            <CardText className="text-ui leading-relaxed" lines={5} text={card.description} />
          ) : (
            <p className="text-muted-foreground">{t`Its card doesn’t say what it does.`}</p>
          )}
        </div>
        {card.skills.length ? (
          <Skills skills={card.skills} />
        ) : (
          <p className="border-t border-border px-4 py-3 text-muted-foreground">
            {t`Its card lists no skills.`}
          </p>
        )}
        <CardFooter action={action} card={card} />
      </div>
    </section>
  );
}
