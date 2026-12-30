import type {
  PluginCard as PluginCardData,
  PluginCardDifference,
  PluginSignIn,
  ViewContainment,
} from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import {
  AppWindowIcon,
  BellIcon,
  BoxesIcon,
  DownloadIcon,
  EyeIcon,
  FolderIcon,
  GlobeIcon,
  HandIcon,
  KeyRoundIcon,
  LayersIcon,
  MessageCircleQuestionIcon,
  PackageIcon,
  PencilLineIcon,
  PlayIcon,
  PlugIcon,
  RepeatIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TerminalIcon,
  TriangleAlertIcon,
  UsersIcon,
  WandSparklesIcon,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { formatList } from '@/lib/locale-format';
import {
  authorSays,
  cardRows,
  changedPhrases,
  confinedSentence,
  containmentSentence,
  isEmptyDifference,
  LISTED,
  packagesSentence,
  wholeCardRows,
  type CardRow,
  type CardRowId,
} from '@/lib/plugin-card-text';
import { cn } from '@/lib/utils';
import { PluginSignIns } from './plugin-sign-ins';
import { TechnicalDetails } from './technical-details';
import { ph, t } from '@lingui/core/macro';

const ICONS: Record<CardRowId, LucideIcon> = {
  access: ShieldAlertIcon,
  project: FolderIcon,
  sees: EyeIcon,
  changes: PencilLineIcon,
  does: WandSparklesIcon,
  stops: HandIcon,
  asks: MessageCircleQuestionIcon,
  online: GlobeIcon,
  sign_ins: KeyRoundIcon,
  runs: PlayIcon,
  replaces: RepeatIcon,
  starts: TerminalIcon,
  hands_work: UsersIcon,
  installs: PackageIcon,
  downloads: DownloadIcon,
  requires: PlugIcon,
  brings: BoxesIcon,
  uses: LayersIcon,
  views: AppWindowIcon,
  adds: LayersIcon,
  behaviors: BellIcon,
  other: TriangleAlertIcon,
};

/** What a person weighs before anything else on the card. */
const HEAVY = new Set<CardRowId>(['access', 'other']);

/** One heading with what it holds; the heading stands above it on a narrow card. */
export function CardFact({
  icon: Icon,
  heading,
  heavy = false,
  children,
}: {
  icon: LucideIcon;
  heading: string;
  heavy?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className="grid min-w-0 grid-cols-[1rem_8.5rem_minmax(0,1fr)] gap-x-2 @max-[30rem]/plugin-card:grid-cols-[1rem_minmax(0,1fr)]"
      data-slot="plugin-card-row"
    >
      <Icon
        aria-hidden="true"
        className={cn('mt-0.5 size-4', heavy ? 'text-warning' : 'text-muted-foreground')}
      />
      <dt className="font-medium text-foreground">{heading}</dt>
      <dd className="min-w-0 text-foreground/90 [overflow-wrap:anywhere] @max-[30rem]/plugin-card:col-start-2">
        {children}
      </dd>
    </div>
  );
}

/** Rows that lead with a name (a host, a tool), which keeps its own first letter. */
const NAMED = new Set<CardRowId>([
  'online',
  'runs',
  'replaces',
  'hands_work',
  'downloads',
  'views',
]);

function Phrases({ row }: { row: CardRow }) {
  const first = NAMED.has(row.id) ? undefined : 'first-letter:uppercase';
  if (LISTED.has(row.id) || row.phrases.length === 1) {
    return <p className={first}>{formatList(row.phrases, { and: true })}</p>;
  }
  return (
    <ul className="grid gap-0.5">
      {row.phrases.map((phrase) => (
        <li className={first} key={phrase}>
          {phrase}
        </li>
      ))}
    </ul>
  );
}

function Rows({ rows, children }: { rows: readonly CardRow[]; children?: ReactNode }) {
  return (
    <dl className="grid min-w-0 gap-1.5">
      {rows.map((row) => (
        <CardFact heading={row.heading} heavy={HEAVY.has(row.id)} icon={ICONS[row.id]} key={row.id}>
          <Phrases row={row} />
        </CardFact>
      ))}
      {children}
    </dl>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-1.5">
      <h3 className="font-medium text-foreground" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Only what a new version changes: what is new, what is gone, what says something else. */
function Difference({
  difference,
  codeChanged,
}: {
  difference: PluginCardDifference;
  codeChanged: boolean;
}) {
  if (isEmptyDifference(difference)) {
    return (
      <p>
        {codeChanged
          ? t`Only its code changed. What it can do, as this card tells it, is the same.`
          : t`Only its text changed. What it can do, as this card tells it, is the same.`}
      </p>
    );
  }
  const changed = changedPhrases(difference);
  return (
    <>
      {difference.added.length ? (
        <Part title={t`New in this version`}>
          <Rows rows={cardRows(difference.added)} />
        </Part>
      ) : null}
      {difference.removed.length ? (
        <Part title={t`No longer in this version`}>
          <Rows rows={cardRows(difference.removed)} />
        </Part>
      ) : null}
      {changed.length ? (
        <Part title={t`Changed in this version`}>
          <ul className="grid gap-2">
            {changed.map((row) => (
              <li className="grid min-w-0 gap-0.5" data-slot="plugin-card-change" key={row.key}>
                <span className="font-medium">{row.name}</span>
                <span className="text-muted-foreground">
                  {t`Before: ${ph({ before: row.before.join(' ') })}`}
                </span>
                <span>{t`Now: ${ph({ now: row.after.join(' ') })}`}</span>
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
    </>
  );
}

/** The hosts the person let it reach themselves, each with a way to take that back. */
function ApprovedHosts({
  reference,
  hosts,
  onChanged,
}: {
  reference: string;
  hosts: readonly string[];
  onChanged: () => void;
}) {
  const repository = useRepository();
  // The question keeps the hosts it was asked with, so one taken back leaves here at once.
  const [left, setLeft] = useState<readonly string[]>();
  const withdraw = useMutation({
    mutationFn: (host: string) => repository.withdrawPluginHost(reference, host),
    onSuccess: (rest) => {
      setLeft(rest);
      onChanged();
    },
  });
  const shown = left ? hosts.filter((host) => left.includes(host)) : hosts;
  if (!shown.length && !withdraw.isError) return null;
  return (
    <CardFact heading={t`You allowed it`} icon={ShieldCheckIcon}>
      <ul className="grid gap-1">
        {shown.map((host) => (
          <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" key={host}>
            <span className="min-w-0">{t`To connect to ${host}`}</span>
            <Button
              aria-label={t`Take back the approval of ${host}`}
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate(host)}
              size="xs"
              type="button"
              variant="outline"
            >
              {t`Take back`}
            </Button>
          </li>
        ))}
      </ul>
      {withdraw.isError ? (
        <div className="text-destructive" role="alert">
          <p>{t`The approval could not be taken back. Try again.`}</p>
          <TechnicalDetails title={t`Technical details`}>
            <p>{withdraw.error.message}</p>
          </TechnicalDetails>
        </div>
      ) : null}
    </CardFact>
  );
}

export interface PluginCardProps {
  marketplace: string;
  /** `null`: it comes in another host's format, which states nothing to show. */
  card: PluginCardData | null;
  plugin: string;
  /** With one, only what the version changes is shown. */
  difference?: PluginCardDifference | null;
  codeChanged?: boolean;
  signIns: readonly PluginSignIn[];
  approvedHosts: readonly string[];
  /** How well this app keeps its page in: said where the person decides to trust it. */
  containment?: ViewContainment | null;
  /** It has a page, and how well this app keeps it in is not known. */
  containmentUnknown?: boolean;
  packages?: readonly { name: string; version: string }[];
  packagesBytes?: number | null;
  /** A secret was given or an approval taken back: read its state again. */
  onChanged: () => void;
  className?: string;
}

/**
 * One plugin, as a person reads about it wherever they decide about it: the question in a
 * conversation, the trust of a marketplace, its page in Plugins. It says what the plugin can
 * see, change, stop, reach and bring, from what the service enforces; the author's own words
 * stand apart, and are named as theirs.
 */
export function PluginCard({
  marketplace,
  card,
  plugin,
  difference = null,
  codeChanged = true,
  signIns,
  approvedHosts,
  containment = null,
  containmentUnknown = false,
  packages = [],
  packagesBytes = null,
  onChanged,
  className,
}: PluginCardProps) {
  if (!card) {
    return (
      <p className={cn('text-menu', className)} data-slot="plugin-card">
        {t`It was written for another agent and does not state what it does, so it cannot be listed here. Read its code before you decide.`}
      </p>
    );
  }
  // A sign-in with its field says the same as its row, so the row gives way to it.
  const asked = new Set(signIns.map(({ name }) => name));
  const whole = difference === null;
  const words = whole ? authorSays(card) : [];
  const fields = whole ? signIns : signIns.filter(({ state }) => state !== 'ready');
  const facts = (
    <>
      <ApprovedHosts
        hosts={approvedHosts}
        onChanged={onChanged}
        reference={`${marketplace}/${plugin}`}
      />
      {packages.length ? (
        <CardFact heading={t`Its packages`} icon={PackageIcon}>
          <TechnicalDetails title={packagesSentence(packages, packagesBytes)}>
            <p>{formatList(packages.map(({ name, version }) => `${name} ${version}`))}</p>
          </TechnicalDetails>
        </CardFact>
      ) : null}
      {containment || containmentUnknown ? (
        <CardFact
          heading={t`Its page`}
          heavy={containment !== 'contained'}
          icon={containment === 'contained' ? ShieldCheckIcon : ShieldAlertIcon}
        >
          {containment
            ? containmentSentence(containment)
            : t`Whether this app keeps its page to what this card lists is not known yet.`}
        </CardFact>
      ) : null}
    </>
  );
  return (
    <div
      className={cn('@container/plugin-card grid min-w-0 gap-3 text-menu leading-5', className)}
      data-slot="plugin-card"
    >
      {whole ? (
        <Rows rows={wholeCardRows(card, asked)}>{facts}</Rows>
      ) : (
        <>
          <Difference codeChanged={codeChanged} difference={difference} />
          <dl className="grid min-w-0 gap-1.5 empty:hidden">{facts}</dl>
        </>
      )}
      <PluginSignIns
        marketplace={marketplace}
        onChanged={onChanged}
        plugin={plugin}
        signIns={fields}
      />
      {whole && card.confined && card.kind === 'plugin' ? (
        <p className="flex min-w-0 items-start gap-2">
          <ShieldCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          <span className="min-w-0">{confinedSentence()}</span>
        </p>
      ) : null}
      {words.length ? (
        <Part title={t`What its author says it does`}>
          <ul className="grid gap-0.5 text-muted-foreground">
            {words.map((said) => (
              <li className="[overflow-wrap:anywhere]" key={said}>
                {said}
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
    </div>
  );
}
