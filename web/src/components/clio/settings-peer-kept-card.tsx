import { MinusIcon, PencilLineIcon } from 'lucide-react';
import { useState, type ReactNode, type Ref } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  PEER_TOKEN_REQUIRED,
  peerCardChanges,
  peerCardStanding,
  peerNeedsToken,
  type PeerCard,
  type PeerCardChanges,
  type PeerCardStanding,
} from '@/lib/peer-card';
import { peerProblem, type Peer } from '@/lib/peers';
import { cn } from '@clio/view-kit/react/cn';
import { StateView } from '@clio/view-kit/react/state-view';
import {
  CardText,
  PeerCardCheckButton,
  PeerCardSkillText,
  PeerCardStandingLine,
  PeerCardView,
} from './settings-peer-card';
import { plural, t } from '@lingui/core/macro';

/** Changes shown before the rest is asked for. */
const FIRST_CHANGES = 6;

const CHANGE = {
  added: { icon: AddIcon, className: 'text-primary' },
  changed: { icon: PencilLineIcon, className: 'text-warning' },
  removed: { icon: MinusIcon, className: 'text-muted-foreground' },
} as const;

/** One change: a sign and a word for what happened, then the thing itself. */
function Change({
  kind,
  label,
  children,
}: {
  kind: keyof typeof CHANGE;
  label: string;
  children: ReactNode;
}) {
  const { icon: Icon, className } = CHANGE[kind];
  return (
    <li className="flex min-w-0 gap-2" data-slot="peer-card-change">
      <span aria-hidden="true" className="flex h-[1lh] shrink-0 items-center text-label">
        <Icon className={cn('size-3', className)} />
      </span>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className={cn('text-label', className)}>{label}</p>
        {children}
      </div>
    </li>
  );
}

/** What a text was before it changed, after what it is now. */
function Was({ text }: { text: string }) {
  return (
    <CardText
      className="text-muted-foreground"
      lines={2}
      text={text ? t`Before: ${text}` : t`Before: nothing`}
    />
  );
}

function CardChanges({ changes }: { changes: PeerCardChanges }) {
  const [all, setAll] = useState(false);
  const { name, version, description } = changes;
  const rows: ReactNode[] = [];
  if (name)
    rows.push(
      <Change key="name" kind="changed" label={t`New name`}>
        <CardText className="font-medium" lines={2} text={name.now || t`Nothing now`} />
        <Was text={name.was} />
      </Change>,
    );
  if (description)
    rows.push(
      <Change key="description" kind="changed" label={t`Describes itself differently`}>
        <CardText lines={3} text={description.now || t`Nothing now`} />
        <Was text={description.was} />
      </Change>,
    );
  changes.added.forEach((skill, index) =>
    rows.push(
      <Change key={`added:${index}:${skill.id}`} kind="added" label={t`New skill`}>
        <PeerCardSkillText isNew skill={skill} />
      </Change>,
    ),
  );
  changes.changed.forEach(({ was, now }, index) =>
    rows.push(
      <Change key={`changed:${index}:${now.id}`} kind="changed" label={t`Changed skill`}>
        <PeerCardSkillText isNew skill={now}>
          {was.name !== now.name ? <Was text={was.name} /> : null}
          {was.description !== now.description ? <Was text={was.description} /> : null}
        </PeerCardSkillText>
      </Change>,
    ),
  );
  changes.removed.forEach((skill, index) =>
    rows.push(
      <Change key={`removed:${index}:${skill.id}`} kind="removed" label={t`No longer offered`}>
        <p className="text-muted-foreground line-through [overflow-wrap:anywhere]" dir="auto">
          {skill.name}
        </p>
      </Change>,
    ),
  );
  return (
    <>
      {version ? (
        <p className="text-pretty [overflow-wrap:anywhere]">
          {version.now && version.was
            ? t`It is now version ${version.now}. The saved card is of version ${version.was}.`
            : version.now
              ? t`It is now version ${version.now}.`
              : t`It no longer says its version.`}
        </p>
      ) : null}
      {rows.length ? (
        <ul aria-label={t`What changed`} className="grid min-w-0 gap-2.5">
          {all ? rows : rows.slice(0, FIRST_CHANGES)}
        </ul>
      ) : null}
      {rows.length > FIRST_CHANGES ? (
        <Button
          aria-expanded={all}
          className="w-full"
          onClick={() => setAll(!all)}
          size="sm"
          type="button"
          variant="outline"
        >
          {all
            ? t`Show fewer changes`
            : plural(rows.length, { one: 'Show the # change', other: 'Show all # changes' })}
        </Button>
      ) : null}
    </>
  );
}

/** Whether a peer can be used, as the service's list has it. */
function keptStanding(peer: Peer): PeerCardStanding {
  const problem = peerProblem(peer);
  if (peer.availability.reason === PEER_TOKEN_REQUIRED) return peerNeedsToken();
  if (problem)
    return {
      kind: 'blocked',
      title: t`This agent can’t be used`,
      reasons: [problem.text],
      remedy: problem.fix,
    };
  if (peer.availability.details?.checked === false)
    return { kind: 'unchecked', title: t`Not checked`, reasons: [] };
  return {
    kind: 'ready',
    title: t({ message: 'Ready to use', context: 'an agent that can be used' }),
    note: peer.tokenSet ? t`Its token is saved.` : undefined,
    reasons: [],
  };
}

/** A line over the card about it, with the one action it calls for. */
function CardNote({
  children,
  action,
  role,
}: {
  children: ReactNode;
  action?: ReactNode;
  role?: 'status';
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p className="min-w-0 flex-[1_1_12rem] text-pretty" role={role}>
        {children}
      </p>
      {action}
    </div>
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
  const fresh = Boolean(live && (chosen || !kept || !changes));
  const shown =
    (chosen || !kept) && live
      ? live
      : kept && live && !changes
        ? { ...live, fetchedAt: kept.fetchedAt }
        : kept;
  // What this peer must offer is the service's to judge; the card alone can't say.
  const lacksSkills = !chosen && peer.availability.reason === 'a2a_skills_missing';
  const standing =
    fresh && live?.live && !(live.live.usable && lacksSkills)
      ? peerCardStanding(live.live)
      : keptStanding(peer);
  const check = onCheck ? (
    <PeerCardCheckButton checking={checking} first={!kept && !live} onCheck={onCheck} />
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
        <CardNote role="status">{t`This becomes the saved card when you save.`}</CardNote>
      ) : changes && live ? (
        <div
          className="grid min-w-0 overflow-hidden rounded-xl border border-warning/45"
          data-slot="peer-card-changes"
        >
          <div className="grid min-w-0 gap-3 px-4 py-3.5">
            <div className="grid gap-0.5" role="status">
              <p className="text-ui font-semibold">{t`The agent changed its card`}</p>
              <p className="text-pretty text-muted-foreground">
                {t`The saved card, below, stays in use until you take the new one.`}
              </p>
            </div>
            <CardChanges changes={changes} />
          </div>
          {live.live && !live.live.usable ? (
            <PeerCardStandingLine standing={peerCardStanding(live.live)} />
          ) : null}
          {takeButton ? <div className="px-4 pt-1 pb-3.5">{takeButton}</div> : null}
        </div>
      ) : live && kept ? (
        <CardNote role="status">{t`The card hasn’t changed.`}</CardNote>
      ) : peer.cardChanged && !live && !checking ? (
        <CardNote>{t`The agent changed its card. Check again to see what is new.`}</CardNote>
      ) : live && take && !kept ? (
        <CardNote action={takeButton}>{t`This card isn’t saved yet.`}</CardNote>
      ) : null}
    </>
  );
  if (!shown)
    return failure || check ? (
      <section
        aria-label={t`Agent card`}
        className="my-3 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-menu"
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
      action={stale ? null : check}
      card={shown}
      headingRef={headingRef}
      notice={stale ? null : notice}
      stale={stale}
      standing={standing}
    />
  );
}
