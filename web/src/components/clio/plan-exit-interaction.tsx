import type {
  Artifact,
  PendingInteraction,
  PendingInteractionResponse,
  SpotterAvailability,
} from '@clio/core/v3';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NotebookTextIcon, PanelRightIcon } from 'lucide-react';
import { MessageResponse } from '@/components/ai-elements/message';
import { Button } from '@clio/view-kit/react/button';
import { cn } from '@clio/view-kit/react/cn';
import { AskButton, AskCard, AskError, AskKeyChip, AskSection } from './ask-card';
import { askKeyAttributes } from './ask-card-keys';
import { useAttentionDraft } from './attention-drafts';
import { focusLost, isEmptyComposer, pendingInteractionDomId } from './interaction-control';
import { OwnerAttribution } from './pending-interaction-notices';
import { PlanDecision, PlanDecisionControls } from './plan-decision-controls';
import { planArtifact } from './plan-artifact';
import { planModeLabel } from './plan-mode-label';
import { planOutline, planSections } from './plan-outline';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ActivityBody } from './activity-row';
import { CopyAction } from './tool-compact-row';
import { formatNumber } from '@clio/view-kit/react/locale-format';
import { plainInlineCode } from '@/lib/inline-code';
import { ph, t } from '@lingui/core/macro';

type PlanExit = NonNullable<NonNullable<PendingInteraction['payload']>['plan_exit']>;

// One scale: section headings 12.5px medium, body 12.5px; when the preview carries its own
// document title (an answered row), h1 and a leading h2/h3 step up to 15px.
// `[&>*+*]` would compile to a universal sibling selector that restyles whole lists on any insert.
const PLAN_MARKDOWN =
  'min-w-0 text-menu leading-[1.55] text-foreground/90 [overflow-wrap:anywhere] [&>:where(:not(:first-child))]:!mt-1.5 [&_p]:!my-0 [&_h1]:!m-0 [&_h1]:!font-heading [&_h1]:!text-h3 [&_h1]:!leading-6 [&_h1]:!font-semibold [&_:is(h2,h3,h4,h5,h6)]:!mb-0 [&_:is(h2,h3,h4,h5,h6)]:!mt-2.5 [&_:is(h2,h3,h4,h5,h6)]:!text-menu [&_:is(h2,h3,h4,h5,h6)]:!leading-5 [&_:is(h2,h3,h4,h5,h6)]:!font-medium [&_:is(h2,h3,h4,h5,h6)]:text-foreground [&>:first-child]:!mt-0 [&_ol]:!mt-0.5 [&_ol]:!mb-0 [&_ol]:!list-outside [&_ol]:!pl-5 [&_ul]:!mt-0.5 [&_ul]:!mb-0 [&_ul]:!list-outside [&_ul]:!pl-5 [&_li]:!my-[3px] [&_li]:!py-0 [&_li>p]:inline [&_code]:!text-label';
const PLAN_TITLE_HEADING =
  '[&>:is(h2,h3):first-child]:!font-heading [&>:is(h2,h3):first-child]:!text-h3 [&>:is(h2,h3):first-child]:!font-semibold';
const GUIDANCE_HEADING = 'mt-2.5 text-menu leading-5 font-medium text-foreground';
// A `- [ ]` item's box is its marker: no bullet beside it, and wrapped lines hang under the text.
const CHECKLIST_MARKDOWN =
  '[&_.contains-task-list]:!pl-0 [&_.task-list-item]:list-none [&_.task-list-item]:pl-[1.125rem] [&_.task-list-item]:-indent-[1.125rem] [&_.task-list-item>input]:!m-0 [&_.task-list-item>input]:mr-1 [&_.task-list-item>input]:size-3 [&_.task-list-item>input]:align-[-1px]';
const LEADING_HEADING = /^#{1,3}\s+(.+?)\s*#*\s*(?:\r?\n|$)/u;

/** Split a leading Markdown heading from the plan body so the card shows its title once. */
function splitPlanHeading(markdown: string | undefined): { heading?: string; body: string } {
  const trimmed = markdown?.trim() ?? '';
  if (!trimmed) return { body: '' };
  const match = LEADING_HEADING.exec(trimmed);
  if (!match) return { body: trimmed };
  return {
    heading: match[1]!.trim(),
    body: trimmed.slice(match[0].length).trimStart(),
  };
}

/** Where the plan lives, short; the full path is on hover. Storage ids are not names. */
function planFileName(path: string) {
  const parts = path
    .split(/[\\/]/u)
    .filter((part) => part && !/^(?:(?:fld|res)_)?[0-9a-f]{16,}$/iu.test(part));
  return parts.slice(-2).join('/') || path;
}

function planGuidance(plan: PlanExit | undefined) {
  const sections = planSections(plan?.plan_content);
  return {
    recommendation: sections.hasRecommendation ? undefined : plan?.recommended_mode,
    risks: sections.hasRisks ? undefined : plan?.risk_notes?.trim(),
  };
}

/** The payload's guidance when the markdown does not already carry it. */
function PlanGuidance({ plan }: { plan: PlanExit | undefined }) {
  const { recommendation, risks } = planGuidance(plan);
  if (!recommendation && !risks) return null;
  return (
    <div className="text-menu leading-[1.6] text-foreground/90" data-slot="plan-guidance">
      {recommendation ? (
        <section>
          <h3 className={GUIDANCE_HEADING}>{t`Execution recommendation`}</h3>
          <p>{planModeLabel(recommendation)}</p>
        </section>
      ) : null}
      {risks ? (
        <section>
          <h3 className={GUIDANCE_HEADING}>{t`Risks`}</h3>
          <p className="whitespace-pre-line">{risks}</p>
        </section>
      ) : null}
    </div>
  );
}

function missingPlanText(plan: PlanExit | undefined) {
  if (plan?.plan_content_status === 'unavailable')
    return t`The saved plan could not be loaded. Request changes, or leave Plan mode without executing.`;
  if (plan?.plan_content_status === 'complete' || plan?.plan_content_status === 'truncated')
    return t`The plan is empty.`;
  return t`The agent is still writing the plan.`;
}

function footerText(plan: PlanExit | undefined, showOutline: boolean) {
  // Only counts add anything here: "Plan truncated" by Execute already says the rest.
  if (plan?.plan_content_status === 'truncated') {
    const shown = plan.plan_content_included_chars;
    const total = plan.plan_content_chars;
    if (shown !== undefined && total !== undefined)
      return t`Showing ${ph({ shown: formatNumber(shown) })} of ${ph({ total: formatNumber(total) })} characters`;
  }
  return showOutline ? planOutline(plan?.plan_content, plan ?? {}) : '';
}

/**
 * The plan as one continuous read-only document: either in full or a single top
 * preview that expands inline with "Show full plan", alongside "Open plan" (O)
 * for the side panel.
 */
function PlanPreview({
  interaction,
  artifact,
  onOpenArtifact,
  hideTitle = false,
  hideSummary = false,
  keys = true,
  className,
}: {
  interaction: PendingInteraction;
  artifact?: Artifact;
  onOpenArtifact?: (artifact: Artifact) => void;
  /** Strip the plan's leading heading when the card header already carries it. */
  hideTitle?: boolean;
  /** Omit the payload summary when the card header already carries it. */
  hideSummary?: boolean;
  /** The card's O key; an answered row's preview has no card keys. */
  keys?: boolean;
  className?: string;
}) {
  const plan = interaction.payload?.plan_exit;
  const rawContent = plan?.plan_content?.trim() ?? '';
  const body = hideTitle ? splitPlanHeading(rawContent).body : rawContent;
  const { recommendation, risks } = planGuidance(plan);
  const hasGuidance = Boolean(recommendation || risks);
  const hasBody = Boolean(body || hasGuidance || !rawContent);
  const [expanded, setExpanded] = useAttentionDraft(`${interaction.id}:plan-expanded`, false);
  const [overflowing, setOverflowing] = useState(false);
  // Under a tight height cap the reading area can get less than a line: show none of it, not a sliver.
  const [cramped, setCramped] = useState(false);
  const clipRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const clip = clipRef.current;
    const bodyEl = bodyRef.current;
    if (!clip || !bodyEl || expanded) return;
    const card = clip.closest<HTMLElement>('[data-slot="ask-card"]');
    const measure = () => {
      setOverflowing(bodyEl.scrollHeight > clip.clientHeight + 1);
      if (!card) return;
      // The room the reading area would get under the card's cap, whether it is shown or
      // collapsed, so collapsing it never changes the answer.
      const cap = Number.parseFloat(getComputedStyle(card).maxHeight);
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const room =
        cap - (card.offsetHeight - card.clientHeight) - (card.scrollHeight - clip.offsetHeight);
      setCramped(Number.isFinite(room) && room < 2.5 * rem);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bodyEl);
    observer.observe(clip);
    if (card) observer.observe(card);
    return () => observer.disconnect();
  }, [expanded, body, hasGuidance]);
  const opens = Boolean(artifact && onOpenArtifact);
  const toggles = Boolean(body || hasGuidance) && (overflowing || expanded);
  const clipped = hasBody && !expanded && overflowing;
  const hidden = hasBody && !expanded && cramped;
  const footer = footerText(plan, clipped || hidden);
  const hasFooter = Boolean(footer || opens || toggles || (!keys && rawContent));
  // Once the actions have taken their own line, the summary has the row to itself and wraps whole.
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const row = footerRef.current;
    if (!row) return;
    const measure = () => {
      const first = row.firstElementChild as HTMLElement | null;
      const last = row.lastElementChild as HTMLElement | null;
      setStacked(
        Boolean(
          first && last && first !== last && last.offsetTop >= first.offsetTop + first.offsetHeight,
        ),
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [hasFooter, footer, expanded]);
  if (!hasBody && !hasFooter) return null;
  return (
    <AskSection
      // Under the card's height cap the reading area gives up height; the footer stays whole.
      className={cn(
        'flex min-h-[36px] flex-col overflow-hidden rounded-lg border border-border bg-background',
        className,
      )}
      data-slot="plan-preview"
    >
      {hasBody ? (
        <div
          className={cn(
            // The padding sits on the body, so the reading area can give up all of its height.
            'min-h-0',
            expanded
              ? 'in-data-ask-capped:clio-scrollbar in-data-ask-capped:max-h-[min(28rem,50dvh)] in-data-ask-capped:overflow-auto'
              : 'max-h-[16rem] overflow-hidden',
            clipped && '[mask-image:linear-gradient(#000_72%,transparent)]',
            hidden && 'hidden',
          )}
          data-plan-clipped={clipped || undefined}
          data-plan-cramped={hidden || undefined}
          data-plan-expanded={expanded || undefined}
          ref={clipRef}
          tabIndex={expanded ? 0 : undefined}
        >
          <div className="px-3.5 py-2.5" ref={bodyRef}>
            {rawContent ? (
              body ? (
                <MessageResponse
                  className={cn(
                    PLAN_MARKDOWN,
                    !hideTitle && PLAN_TITLE_HEADING,
                    CHECKLIST_MARKDOWN,
                  )}
                >
                  {body}
                </MessageResponse>
              ) : null
            ) : (
              <div className="grid gap-1 text-menu leading-[1.6]">
                {plan?.summary && !hideSummary ? (
                  <p className="text-foreground/90">{plan.summary}</p>
                ) : null}
                <p className="text-muted-foreground" data-hint={plan?.plan_content_error}>
                  {missingPlanText(plan)}
                </p>
              </div>
            )}
            <PlanGuidance plan={plan} />
          </div>
        </div>
      ) : null}
      {hasFooter ? (
        <div
          ref={footerRef}
          // rem, so the footer grows with its buttons at larger interface sizes. The summary's
          // basis is its whole line, so whenever it can't fit beside the buttons, the actions
          // take their own line rather than cutting the summary short.
          className={cn(
            'flex min-h-[2.125rem] min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-border py-[0.3125rem] pr-1.5 pl-3 text-label whitespace-nowrap text-muted-foreground',
            hasBody && !hidden && 'border-t',
            !footer && !opens && !toggles && 'hidden pointer-coarse:flex max-sm:flex',
          )}
          data-slot="plan-preview-footer"
        >
          {footer ? (
            <span
              className={cn('min-w-0 flex-auto', stacked ? 'whitespace-normal' : 'truncate')}
              data-plan-summary-stacked={stacked || undefined}
            >
              {footer}
            </span>
          ) : null}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {!keys && rawContent ? (
              // The row's hover Copy can't be reached by touch or on a phone; the footer carries it there.
              <span className="hidden shrink-0 pointer-coarse:inline-flex max-sm:inline-flex">
                <CopyAction label={t`Copy plan`} value={rawContent} />
              </span>
            ) : null}
            {toggles ? (
              <AskButton
                {...(keys && !opens ? askKeyAttributes(['o']) : {})}
                aria-expanded={expanded}
                className="h-6 px-2 text-meta"
                data-plan-toggle
                onClick={() => setExpanded((value) => !value)}
              >
                <span className="inline-flex items-center gap-1.5">
                  {expanded ? t`Show less` : t`Show full plan`}
                  {keys && !opens ? <AskKeyChip askKey="o" /> : null}
                </span>
              </AskButton>
            ) : null}
            {opens && artifact ? (
              <AskButton
                {...(keys ? askKeyAttributes(['o']) : {})}
                className="h-6 px-2 text-meta"
                onClick={() => onOpenArtifact?.(artifact)}
              >
                <span className="inline-flex items-center gap-1.5">
                  <PanelRightIcon aria-hidden="true" className="size-3.5" />
                  {t`Open plan`}
                  {keys ? <AskKeyChip askKey="o" /> : null}
                </span>
              </AskButton>
            ) : null}
          </div>
        </div>
      ) : null}
    </AskSection>
  );
}

function planCard(interactionId: string): HTMLElement | null {
  return (
    document
      .getElementById(pendingInteractionDomId(interactionId))
      ?.closest<HTMLElement>('[data-slot="ask-card"]') ?? null
  );
}

/** Plans that have already been offered focus in this page. */
const focusedPlans = new Set<string>();

export function InlinePlanExitResponse({
  artifacts,
  interaction,
  onOpenArtifact,
  onResponse,
}: {
  artifacts: Record<string, Artifact>;
  interaction: PendingInteraction;
  onOpenArtifact?: (artifact: Artifact) => void;
  onResponse?: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
}) {
  const [responding, setResponding] = useState(false);
  const [responseError, setResponseError] = useState<Error>();
  // The control that answered, so a failed answer hands focus back to it once
  // it is enabled again rather than leaving focus on the page.
  const answeredFrom = useRef<HTMLElement | null>(null);
  const artifact = planArtifact(interaction, artifacts);
  const pending = interaction.status === 'pending';
  useEffect(() => {
    // Like a docked card, a plan that arrives takes focus when nothing holds it
    // or the composer is empty; once per plan, so a remount never steals focus.
    if (!pending || focusedPlans.has(interaction.id)) return;
    focusedPlans.add(interaction.id);
    const active = document.activeElement;
    if (!focusLost(active) && !isEmptyComposer(active)) return;
    // Programmatic focus is not keyboard focus; Chromium would otherwise draw the focus edge.
    planCard(interaction.id)?.focus({ preventScroll: true, focusVisible: false });
  }, [interaction.id, pending]);
  useEffect(() => {
    if (responding || !responseError || !answeredFrom.current) return;
    const control = answeredFrom.current;
    answeredFrom.current = null;
    if (!focusLost()) return;
    const usable =
      control.isConnected && !(control instanceof HTMLButtonElement && control.disabled);
    (usable ? control : planCard(interaction.id))?.focus({ preventScroll: true });
  }, [interaction.id, responding, responseError]);
  const respond = async (target: PendingInteraction, response: PendingInteractionResponse) => {
    if (!onResponse || responding) return;
    const active = document.activeElement;
    answeredFrom.current =
      active instanceof HTMLElement && planCard(interaction.id)?.contains(active) ? active : null;
    setResponding(true);
    setResponseError(undefined);
    try {
      await onResponse(target, response);
    } catch (error) {
      setResponseError(error instanceof Error ? error : new Error(String(error)));
      throw error;
    } finally {
      setResponding(false);
    }
  };
  return (
    <PlanExitResponse
      artifact={artifact}
      disabled={responding || !onResponse}
      interaction={interaction}
      onOpenArtifact={onOpenArtifact}
      onResponse={respond}
      responseError={responseError}
      showOwner={false}
    />
  );
}

/**
 * The plan decision folded into its activity row: the chevron shows the plan
 * that was decided under it; hover copies it or opens it in the right pocket.
 */
function AnsweredPlan({
  artifact,
  interaction,
  onOpenArtifact,
}: {
  artifact?: Artifact;
  interaction: PendingInteraction;
  onOpenArtifact?: (artifact: Artifact) => void;
}) {
  const [shown, setShown] = useAttentionDraft(`${interaction.id}:plan-shown`, false);
  const opens = artifact && onOpenArtifact ? artifact : undefined;
  const content = interaction.payload?.plan_exit?.plan_content?.trim();
  return (
    <div
      className="min-w-0"
      data-interaction-kind="plan_exit"
      id={pendingInteractionDomId(interaction.id)}
    >
      <PlanDecision
        actions={
          content || opens ? (
            <>
              {content ? (
                <CopyAction label={t`Copy plan`} value={content} />
              ) : (
                <span className="w-[22px]" />
              )}
              {opens ? (
                <NamedTooltip label={t`Open plan`}>
                  <Button
                    aria-label={t`Open plan`}
                    className="size-[22px] rounded-[5px] p-0 text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-[13px]"
                    data-activity-action="open"
                    onClick={() => onOpenArtifact?.(opens)}
                    variant="ghost"
                  >
                    <PanelRightIcon aria-hidden="true" />
                  </Button>
                </NamedTooltip>
              ) : null}
            </>
          ) : null
        }
        interaction={interaction}
        onOpenChange={content ? setShown : undefined}
        open={content ? shown : undefined}
      />
      {shown && content ? (
        <ActivityBody framed={false} label={t`Plan`}>
          <PlanPreview
            artifact={opens}
            interaction={interaction}
            keys={false}
            onOpenArtifact={onOpenArtifact}
          />
        </ActivityBody>
      ) : null}
    </div>
  );
}

/** The plan card: preview with a fade, Open plan, then Plan ready and the decision. */
export function PlanExitResponse({
  artifact,
  interaction,
  disabled,
  onOpenArtifact,
  onResponse,
  ownerLabel,
  responseError,
  showOwner,
  spotterAvailability,
}: {
  artifact?: Artifact;
  interaction: PendingInteraction;
  disabled?: boolean;
  onOpenArtifact?: (artifact: Artifact) => void;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
  ownerLabel?: string;
  responseError?: Error;
  showOwner: boolean;
  /** What the service reports about SPOTTER review; read from the service when omitted. */
  spotterAvailability?: SpotterAvailability;
}) {
  if (interaction.status !== 'pending')
    return (
      <AnsweredPlan artifact={artifact} interaction={interaction} onOpenArtifact={onOpenArtifact} />
    );
  const plan = interaction.payload?.plan_exit;
  const actions = interaction.actions ?? [];
  const canAnswer = actions.includes('answer');
  const file = plan?.plan_file;
  const { heading } = splitPlanHeading(plan?.plan_content);
  const summary = plan?.summary?.trim();
  const title = heading
    ? plainInlineCode(heading)
    : summary
      ? plainInlineCode(summary)
      : file
        ? planFileName(file)
        : t`Plan waiting for your decision`;
  return (
    <AskCard
      data-interaction-kind="plan_exit"
      icon={NotebookTextIcon}
      id={pendingInteractionDomId(interaction.id)}
      kind="plan"
      owner={
        showOwner ? (
          <OwnerAttribution interaction={interaction} ownerLabel={ownerLabel} show />
        ) : undefined
      }
      title={title}
      titleText={title}
      wrapTitle
    >
      <PlanPreview
        artifact={artifact}
        hideSummary={!heading && Boolean(summary)}
        hideTitle={Boolean(heading)}
        interaction={interaction}
        onOpenArtifact={onOpenArtifact}
      />
      <AskError error={responseError} />
      {canAnswer ? (
        <PlanDecisionControls
          disabled={disabled}
          interaction={interaction}
          onResponse={onResponse}
          spotterAvailability={spotterAvailability}
        />
      ) : (
        <AskSection className="mt-2.5 text-meta text-muted-foreground">
          {t`Plan controls are not available yet.`}
        </AskSection>
      )}
    </AskCard>
  );
}
