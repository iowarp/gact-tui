import { ChevronRightIcon } from 'lucide-react';
import { useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { ExternalLink } from '@/components/ui/external-link';
import { formatDateTime, formatList } from '@/lib/locale-format';
import {
  peerCardChanges,
  peerCardNeeds,
  peerCardProblemText,
  type PeerCard,
  type PeerCardChanges,
  type PeerCardSkill,
} from '@/lib/peer-card';
import type { Peer } from '@/lib/peers';
import { cn } from '@/lib/utils';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from './primitives/state-view';
import { Tag } from './primitives/tag';
import { TruncatedText } from './primitives/truncated-text';
import { useHasTruncatedText } from './primitives/use-has-truncated-text';
import { ph, plural, t } from '@lingui/core/macro';

/** Skills shown before the rest is asked for; a card may have fifty. */
const FIRST_SKILLS = 6;
/** Up to this many skills, their examples are open from the start. */
const FEW_SKILLS = 3;
const LINK =
  'rounded-sm text-accent-foreground underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring';
const QUIET_BUTTON =
  'w-fit rounded-sm text-left text-label text-accent-foreground underline-offset-3 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring';

/** Another party's words, as they are: a few lines, and the rest on request. */
function CardText({ text, lines, className }: { text: string; lines: number; className?: string }) {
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

function Disclosure({
  label,
  name,
  defaultOpen = false,
  children,
}: {
  label: string;
  /** The whole name for a screen reader, when the label alone is ambiguous in a list. */
  name?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger asChild>
        <button
          aria-label={name}
          className="flex w-fit max-w-full items-center gap-1 rounded-sm text-left text-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          type="button"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              'size-3 shrink-0 transition-transform motion-reduce:transition-none',
              open && 'rotate-90',
            )}
          />
          {label}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="min-w-0 pt-1 pl-4">{children}</CollapsibleContent>
    </Collapsible>
  );
}

function Skill({ skill, examplesOpen }: { skill: PeerCardSkill; examplesOpen: boolean }) {
  const count = plural(skill.examples.length, { one: '# example', other: '# examples' });
  return (
    <li className="grid min-w-0 gap-1 py-2 last:pb-0" data-slot="peer-card-skill">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
        <span className="min-w-0 font-medium" dir="auto">
          {skill.name}
        </span>
        {skill.id && skill.id !== skill.name ? (
          <span className="min-w-0 font-mono text-caption text-muted-foreground">{skill.id}</span>
        ) : null}
      </div>
      {skill.description ? (
        <CardText className="text-muted-foreground" lines={3} text={skill.description} />
      ) : null}
      {skill.tags.length ? (
        <ul aria-label={t`Tags`} className="flex min-w-0 flex-wrap gap-1">
          {skill.tags.map((tag, index) => (
            <li className="flex min-w-0" key={`${index}:${tag}`}>
              <Tag className="max-w-full shrink" tone="chip" width="auto">
                {tag}
              </Tag>
            </li>
          ))}
        </ul>
      ) : null}
      {skill.examples.length ? (
        <Disclosure defaultOpen={examplesOpen} label={count} name={`${count}: ${skill.name}`}>
          <ul className="grid min-w-0 gap-1">
            {skill.examples.map((example, index) => (
              <li
                className="min-w-0 border-l-2 border-border pl-2 [overflow-wrap:anywhere]"
                dir="auto"
                key={`${index}:${example}`}
              >
                {example}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </li>
  );
}

function Skills({ skills, label }: { skills: readonly PeerCardSkill[]; label: string }) {
  const [all, setAll] = useState(false);
  const headingId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const shown = all ? skills : skills.slice(0, FIRST_SKILLS);
  return (
    <div className="min-w-0">
      <h4 className="text-label font-normal text-muted-foreground" id={headingId}>
        {label}
      </h4>
      <ul aria-labelledby={headingId} className="divide-y divide-border/70" ref={listRef}>
        {shown.map((skill, index) => (
          <Skill
            examplesOpen={skills.length <= FEW_SKILLS}
            key={`${index}:${skill.id}`}
            skill={skill}
          />
        ))}
      </ul>
      {skills.length > FIRST_SKILLS ? (
        <button
          aria-expanded={all}
          className={QUIET_BUTTON}
          onClick={() => {
            setAll(!all);
            if (all) listRef.current?.scrollIntoView({ block: 'nearest' });
          }}
          type="button"
        >
          {all
            ? t`Show fewer skills`
            : plural(skills.length, { one: 'Show the # skill', other: 'Show all # skills' })}
        </button>
      ) : null}
    </div>
  );
}

const skillsLabel = (count: number) => plural(count, { one: '# skill', other: '# skills' });

function cardFacts(card: PeerCard): KeyValueItem[] {
  const { organization, url } = card.provider;
  const items: KeyValueItem[] = [];
  if (organization || url)
    items.push({
      label: t`Provided by`,
      value: url ? (
        <ExternalLink className={LINK} href={url}>
          {organization || url}
        </ExternalLink>
      ) : (
        organization
      ),
      wrap: true,
    });
  if (card.version) items.push({ label: t`Version`, value: card.version, mono: true, wrap: true });
  if (card.live) items.push({ label: t`Needs`, value: peerCardNeeds(card.live), wrap: true });
  if (card.live?.documentationUrl)
    items.push({
      label: t`Documentation`,
      value: (
        <ExternalLink className={LINK} href={card.live.documentationUrl}>
          {card.live.documentationUrl}
        </ExternalLink>
      ),
      wrap: true,
    });
  return items;
}

function connectionFacts(card: PeerCard): KeyValueItem[] {
  const { live } = card;
  if (!live) return [];
  const items: KeyValueItem[] = [];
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
    items.push({ label: t`Returns`, value: formatList(live.outputModes), mono: true, wrap: true });
  return items;
}

/** Why the service can't use the agent; `except` is a reason already said at its field. */
function CardProblems({ card, except }: { card: PeerCard; except?: string }) {
  const problems = (card.live?.problems ?? []).filter(({ code }) => code !== except);
  if (!card.live || card.live.usable || (!problems.length && card.live.problems.length))
    return null;
  return (
    <div
      className="grid gap-1 rounded-md border border-warning/45 px-2.5 py-2 text-pretty [overflow-wrap:anywhere]"
      data-slot="peer-card-problems"
      role="alert"
    >
      <p className="font-medium">{t`This agent can’t be used`}</p>
      {problems.map((problem, index) => {
        const text = peerCardProblemText(problem);
        return (
          <div key={`${index}:${problem.code}`}>
            <p>{text}</p>
            {problem.message && problem.message !== text ? (
              <p className="text-muted-foreground">{problem.message}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** An agent's card, as its owner wrote it: what it is, what it can do and what it needs. */
export function PeerCardView({
  card,
  problemAtField,
  stale = false,
  notice,
  actions,
  headingRef,
}: {
  card: PeerCard;
  /** The code of a problem the form shows at its field. */
  problemAtField?: string;
  /** The card of another address or token than the form has now. */
  stale?: boolean;
  /** What a check of a kept card found, over the card. */
  notice?: ReactNode;
  /** Controls at the end of the card's title line. */
  actions?: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const facts = cardFacts(card);
  const connection = connectionFacts(card);
  return (
    <section
      aria-label={t`Agent card`}
      className="my-3 grid min-w-0 gap-2.5 rounded-lg border border-border bg-muted/30 p-3 text-menu"
      data-slot="peer-card"
    >
      {stale ? (
        <p className="text-pretty" role="status">
          {t`The address or the token changed. Check it again to see its card.`}
        </p>
      ) : null}
      {notice}
      <div
        className={cn('grid min-w-0 gap-2.5', stale && 'opacity-45')}
        data-slot="peer-card-body"
        inert={stale}
      >
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
          <div className="min-w-0 flex-[1_1_10rem]">
            <h3
              className="text-ui leading-snug font-semibold outline-none [overflow-wrap:anywhere]"
              dir="auto"
              ref={headingRef}
              tabIndex={-1}
            >
              {card.name || t`An agent without a name`}
            </h3>
            {card.fetchedAt ? (
              <p className="text-label text-muted-foreground">
                {t`Read ${ph({ date: formatDateTime(card.fetchedAt) })}`}
              </p>
            ) : null}
          </div>
          {actions}
        </div>
        <CardProblems card={card} except={problemAtField} />
        {card.description ? (
          <CardText lines={6} text={card.description} />
        ) : (
          <p className="text-muted-foreground">{t`Its card doesn’t say what it does.`}</p>
        )}
        {facts.length ? (
          <div className="@container">
            <KeyValueGrid items={facts} variant="facts" />
          </div>
        ) : null}
        {card.skills.length ? (
          <Skills label={skillsLabel(card.skills.length)} skills={card.skills} />
        ) : (
          <p className="text-muted-foreground">{t`Its card lists no skills.`}</p>
        )}
        {connection.length ? (
          <Disclosure label={t`Connection details`}>
            <div className="@container">
              <KeyValueGrid items={connection} variant="facts" />
            </div>
          </Disclosure>
        ) : null}
      </div>
    </section>
  );
}

function WasNow({ label, was, now }: { label: string; was: string; now: string }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <h4 className="text-label font-normal text-muted-foreground">{label}</h4>
      <CardText lines={4} text={now || t`Nothing now`} />
      <div className="flex min-w-0 gap-1.5 text-muted-foreground">
        <span className="shrink-0">
          {t({ message: 'Was:', context: 'a value before it changed' })}
        </span>
        <div className="min-w-0 flex-1">
          <CardText lines={2} text={was || t`Nothing`} />
        </div>
      </div>
    </div>
  );
}

function CardChanges({ changes }: { changes: PeerCardChanges }) {
  return (
    <>
      {changes.name ? <WasNow label={t`Name`} {...changes.name} /> : null}
      {changes.version ? <WasNow label={t`Version`} {...changes.version} /> : null}
      {changes.description ? <WasNow label={t`What it does`} {...changes.description} /> : null}
      {changes.added.length ? <Skills label={t`New skills`} skills={changes.added} /> : null}
      {changes.changed.length ? (
        <Skills label={t`Changed skills`} skills={changes.changed} />
      ) : null}
      {changes.removed.length ? (
        <div className="min-w-0">
          <h4 className="text-label font-normal text-muted-foreground">{t`Skills it no longer has`}</h4>
          <p className="[overflow-wrap:anywhere]">
            {formatList(changes.removed.map((skill) => skill.name))}
          </p>
        </div>
      ) : null}
    </>
  );
}

/**
 * The card a peer keeps, a way to read the agent's card again, and what differs. The kept
 * card stays until the person takes the new one.
 */
export function PeerKeptCard({
  peer,
  live,
  checking,
  failure,
  problemAtField,
  stale,
  onCheck,
  take,
  headingRef,
}: {
  peer: Peer;
  /** The agent's card as it is now, once it was read. */
  live?: PeerCard;
  checking: boolean;
  /** Why the card couldn't be read. */
  failure?: string;
  problemAtField?: string;
  stale?: boolean;
  /** Absent where the service can't read the card for the person. */
  onCheck?: () => void;
  /** Keep the new card in place of the old; `chosen` when a form does it on saving. */
  take?: { onTake: () => void; pending: boolean; chosen?: boolean };
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const kept = peer.keptCard;
  const changes = live && kept ? peerCardChanges(kept, live) : undefined;
  const chosen = Boolean(live && take?.chosen);
  // Unchanged, the fresh read says more: what it needs and how it is called.
  const shown =
    (chosen || !kept) && live
      ? live
      : kept && live && !changes
        ? { ...live, fetchedAt: kept.fetchedAt }
        : kept;
  const check = onCheck ? (
    <Button disabled={checking} onClick={onCheck} size="sm" type="button" variant="outline">
      {checking
        ? t`Checking…`
        : kept || live
          ? t`Check again`
          : t({ message: 'Check', context: 'verb: read an agent’s card' })}
    </Button>
  ) : null;
  const takeButton =
    take && live && !chosen && (changes || !kept) ? (
      <Button
        className="w-fit"
        disabled={take.pending}
        onClick={take.onTake}
        size="sm"
        type="button"
      >
        {take.pending ? t`Saving…` : kept ? t`Use the new card` : t`Save this card`}
      </Button>
    ) : null;
  const notice = (
    <>
      {failure ? (
        <p className="text-pretty text-destructive" role="alert">
          {failure}
        </p>
      ) : null}
      {chosen ? (
        <p className="text-pretty" role="status">
          {t`This becomes the saved card when you save.`}
        </p>
      ) : changes && live ? (
        <div
          className="grid min-w-0 gap-2.5 rounded-md border border-warning/45 bg-popover p-2.5"
          data-slot="peer-card-changes"
        >
          <div className="grid gap-0.5" role="status">
            <p className="font-medium">{t`The agent changed its card`}</p>
            <p className="text-pretty text-muted-foreground">
              {t`The saved card, below, stays in use until you take the new one.`}
            </p>
          </div>
          <CardChanges changes={changes} />
          <CardProblems card={live} except={problemAtField} />
          {takeButton}
        </div>
      ) : live && kept ? (
        <p role="status">{t`The card hasn’t changed.`}</p>
      ) : peer.cardChanged && !live && !checking ? (
        <p className="text-pretty">{t`The agent changed its card. Check again to see what is new.`}</p>
      ) : live && take && !kept ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-[1_1_12rem] text-pretty">{t`This card isn’t saved yet.`}</p>
          {takeButton}
        </div>
      ) : null}
    </>
  );
  if (!shown)
    return failure || check ? (
      <section
        aria-label={t`Agent card`}
        className="my-3 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-3 text-menu"
        data-slot="peer-card"
      >
        <div className="min-w-0 flex-[1_1_12rem]">
          {failure ? null : checking ? (
            <StateView className="px-0" kind="loading" size="row" title={t`Reading its card…`} />
          ) : (
            <p>{t`No card of this agent is saved.`}</p>
          )}
          {notice}
        </div>
        {check}
      </section>
    ) : null;
  return (
    <PeerCardView
      actions={stale ? null : check}
      card={shown}
      headingRef={headingRef}
      notice={stale ? null : notice}
      problemAtField={problemAtField}
      stale={stale}
    />
  );
}
