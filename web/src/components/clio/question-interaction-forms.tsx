import type {
  PendingInteraction,
  PendingInteractionField,
  PendingInteractionResponse,
} from '@clio/core/v3';
import {
  AlertTriangleIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LinkIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FieldGroup } from '@clio/view-kit/react/field';
import { linkBrowserTooltip, openLink } from '@/lib/open-link';
import { consumeShiftExternalLink } from '@clio/view-kit/a2ui/link-intent';
import { serverOwnerName } from '@/lib/a2ui/server-surface';
import { AskBody, AskButton, AskError, AskFacts, AskOptions, AskSection } from './ask-card';
import { BinaryAsk } from './ask-binary';
import { ApprovalDecision } from './approval-decision';
import { AskComment } from './ask-comment';
import {
  declaredAskContext,
  declaredChoiceContext,
  withDeclaredChoices,
} from '@/lib/declared-choices';
import { jobFromInteraction } from '@/lib/job-snapshot';
import { QuestionChoiceRows } from './question-choice-card';
import { ChoiceEvidence, ChoiceNote } from './question-choice-context';
import {
  answerChoiceField,
  approvalPair,
  choiceField,
  fieldChoices,
  fieldErrorsFromMessage,
  fieldPair,
  fieldTitle,
  initialValues,
  loneBooleanField,
  normalizedSubmissionValues,
  validateFields,
} from './question-form-shapes';
import { SchemaField } from './question-schema-field';
import { QuestionResponseFrame as QuestionFrame } from './question-response-frame';
import { useQuestionDraftValue } from './question-answer-context';
import { ph, t } from '@lingui/core/macro';

interface QuestionSurfaceProps {
  interaction: PendingInteraction;
  disabled?: boolean;
  ownerLabel?: string;
  responseError?: Error;
  showOwner: boolean;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
}

/** Structured MCP elicitation form using the server-projected field schema. */
export function StructuredQuestionResponse(props: QuestionSurfaceProps) {
  const { interaction } = props;
  const fields = withDeclaredChoices(interaction, interaction.payload?.fields ?? []);
  const [values, setValues] = useQuestionDraftValue(interaction.id, 'fields', () =>
    initialValues(interaction),
  );
  // A form's free answer is its comment: it goes with whichever answer the person gives.
  const [comment, setComment] = useQuestionDraftValue(interaction.id, 'answer', '');
  const note = comment.trim();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const serverErrors = fieldErrorsFromMessage(props.responseError?.message, fields);
  const errors = { ...serverErrors, ...fieldErrors };
  const job = jobFromInteraction(interaction.payload);
  const loneBoolean = loneBooleanField(fields);
  const answerChoice = loneBoolean ? undefined : answerChoiceField(fields);
  const answerApproval = answerChoice ? approvalPair(answerChoice, job) : undefined;
  const answerPair = answerChoice && !answerApproval ? fieldPair(answerChoice) : undefined;
  const askContext = declaredAskContext(interaction);
  // After a failed Send the first field to fix takes focus and comes into view, even when the
  // capped card or a narrow window holds it out of sight.
  const fieldsRef = useRef<HTMLDivElement>(null);
  const revealInvalid = useRef(false);
  useEffect(() => {
    if (!revealInvalid.current) return;
    revealInvalid.current = false;
    const field = fieldsRef.current?.querySelector<HTMLElement>('[data-invalid="true"]');
    if (!field) return;
    // Focusing a radio does not choose it: a yes/no stays unanswered until the person picks.
    const control = field.querySelector<HTMLElement>(
      '[role="radio"], [role="checkbox"], input, textarea, select',
    );
    field.scrollIntoView({ block: 'nearest' });
    control?.focus({ preventScroll: true });
  }, [fieldErrors]);

  const submit = async (override?: Record<string, unknown>, comment?: string) => {
    const current = override ? { ...values, ...override } : values;
    const validation = validateFields(fields, current);
    revealInvalid.current = true;
    setFieldErrors(validation);
    if (Object.keys(validation).length > 0) return;
    const submissionValues = normalizedSubmissionValues(fields, current);
    setSending(true);
    try {
      await props.onResponse(interaction, {
        action: 'answer',
        metadata: Object.fromEntries(
          fields
            .map((field) => [field.name, submissionValues[field.name]] as const)
            .filter((entry) => entry[1] !== undefined),
        ),
        ...(comment ? { answer: comment } : {}),
      });
    } catch (thrown) {
      const message = thrown instanceof Error ? thrown.message : String(thrown);
      revealInvalid.current = true;
      setFieldErrors(fieldErrorsFromMessage(message, fields));
    } finally {
      setSending(false);
    }
  };

  const commentField = (
    <AskComment disabled={props.disabled || sending} onValueChange={setComment} value={comment} />
  );

  if (loneBoolean) {
    // A yes/no approval is answered only by choosing Yes or No. Nothing is
    // preselected, so no stray Send can submit a default for the person.
    return (
      <QuestionFrame {...props} formDeclines>
        <AskError error={props.responseError} />
        {loneBoolean.description ? (
          <AskBody>
            <AskSection className="text-meta text-muted-foreground">
              {loneBoolean.description}
            </AskSection>
          </AskBody>
        ) : null}
        {errors[loneBoolean.name] ? (
          <AskSection className="text-meta text-destructive" role="alert">
            {errors[loneBoolean.name]}
          </AskSection>
        ) : null}
        {commentField}
        <BinaryAsk
          accept={{ label: t`Yes`, onChoose: () => submit({ [loneBoolean.name]: true }, note) }}
          decline={{ label: t`No`, onChoose: () => submit({ [loneBoolean.name]: false }, note) }}
          disabled={props.disabled}
          label={loneBoolean.title || t`Answer`}
        />
        <ChoiceEvidence context={askContext} />
      </QuestionFrame>
    );
  }

  const choice = choiceField(fields);
  if (choice) {
    // One choice is answered by pressing its option. As with yes/no, a pair's Enter picks
    // neither, so no keypress can give a consent the person did not choose.
    const busy = props.disabled || sending;
    const answer = async (value: unknown, comment?: string) => {
      setSending(true);
      try {
        await props.onResponse(interaction, {
          action: 'answer',
          metadata: { [choice.name]: value },
          ...(comment ? { answer: comment } : {}),
        });
      } catch (thrown) {
        const message = thrown instanceof Error ? thrown.message : String(thrown);
        setFieldErrors({ [choice.name]: message });
      } finally {
        setSending(false);
      }
    };
    const approval = approvalPair(choice, job);
    const pair = approval ? undefined : fieldPair(choice);
    const choiceContext = declaredChoiceContext(interaction, choice.name);
    // Relay's note is also the field's description: it is said once, beside the answers.
    const choiceDescription =
      choice.description?.trim() === choiceContext.note ? undefined : choice.description;
    return (
      <QuestionFrame {...props} formDeclines={Boolean(pair || approval)}>
        <AskError error={props.responseError} />
        {choiceDescription ? (
          <AskBody>
            <AskSection className="text-meta text-muted-foreground">{choiceDescription}</AskSection>
          </AskBody>
        ) : null}
        {errors[choice.name] ? (
          <AskSection className="text-meta text-destructive" role="alert">
            {errors[choice.name]}
          </AskSection>
        ) : null}
        {approval ? null : <ChoiceNote context={choiceContext} />}
        {approval ? (
          <ApprovalDecision
            context={
              <>
                <ChoiceNote boxed context={choiceContext} />
                <ChoiceEvidence context={choiceContext} />
              </>
            }
            comment={comment}
            cost={approval.cost}
            declineLabel={approval.decline.label}
            disabled={busy}
            label={fieldTitle(choice)}
            onCommentChange={setComment}
            onDecline={(comment) => answer(approval.decline.value, comment)}
            scopes={[
              {
                label: approval.accept.label,
                onApprove: (comment) => answer(approval.accept.value, comment),
              },
            ]}
          />
        ) : pair ? (
          <>
            {commentField}
            <BinaryAsk
              accept={{ label: pair.accept.label, onChoose: () => answer(pair.accept.value, note) }}
              decline={{
                label: pair.decline.label,
                onChoose: () => answer(pair.decline.value, note),
              }}
              disabled={props.disabled}
              label={fieldTitle(choice)}
            />
          </>
        ) : (
          <>
            {commentField}
            <QuestionChoiceRows
              choices={fieldChoices(choice)}
              disabled={busy}
              label={fieldTitle(choice)}
              mode="answer"
              noEnter
              onChoose={(index) => void answer(choice.enum?.[Number(index)], note)}
            />
          </>
        )}
        {approval ? null : <ChoiceEvidence context={choiceContext} />}
      </QuestionFrame>
    );
  }

  const renderField = (field: PendingInteractionField, compact?: boolean) => (
    <SchemaField
      compact={compact}
      prefix={interaction.id}
      disabled={props.disabled || sending}
      error={errors[field.name]}
      field={field}
      key={field.name}
      onChange={(value) => {
        setValues((current) => ({ ...current, [field.name]: value }));
        setFieldErrors((current) => {
          if (!current[field.name]) return current;
          const next = { ...current };
          delete next[field.name];
          return next;
        });
      }}
      value={values[field.name]}
    />
  );

  if (answerChoice) {
    // The form's one open choice answers it on the shared option rows, which stay in view
    // under a capped card; the other fields (already filled) sit above them, compact.
    const options = answerChoice.enum ?? [];
    const others = fields.filter((field) => field.name !== answerChoice.name);
    const answerContext = declaredChoiceContext(interaction, answerChoice.name);
    const answerDescription =
      answerChoice.description?.trim() === answerContext.note
        ? undefined
        : answerChoice.description;
    return (
      <QuestionFrame {...props} formDeclines={Boolean(answerPair || answerApproval)}>
        <AskError error={props.responseError} />
        {answerDescription || others.length ? (
          <AskBody
            className={
              others.length
                ? 'in-data-ask-capped:min-h-[min(var(--ask-body-content,0px),12rem)]'
                : undefined
            }
          >
            {answerDescription ? (
              <AskSection className="text-meta text-muted-foreground">
                {answerDescription}
              </AskSection>
            ) : null}
            {others.length ? (
              <AskSection className="pb-0.5">
                <FieldGroup className="gap-2.5 text-menu" ref={fieldsRef}>
                  {others.map((field) => renderField(field, true))}
                </FieldGroup>
              </AskSection>
            ) : null}
          </AskBody>
        ) : null}
        {errors[answerChoice.name] ? (
          <AskSection className="text-meta text-destructive" role="alert">
            {errors[answerChoice.name]}
          </AskSection>
        ) : null}
        {answerApproval ? null : <ChoiceNote context={answerContext} />}
        {answerApproval ? (
          <ApprovalDecision
            context={
              <>
                <ChoiceNote boxed context={answerContext} />
                <ChoiceEvidence context={answerContext} />
              </>
            }
            comment={comment}
            cost={answerApproval.cost}
            declineLabel={answerApproval.decline.label}
            disabled={props.disabled || sending}
            label={fieldTitle(answerChoice)}
            onCommentChange={setComment}
            onDecline={(comment) =>
              submit({ [answerChoice.name]: answerApproval.decline.value }, comment)
            }
            scopes={[
              {
                label: answerApproval.accept.label,
                onApprove: (comment) =>
                  submit({ [answerChoice.name]: answerApproval.accept.value }, comment),
              },
            ]}
          />
        ) : answerPair ? (
          <>
            {commentField}
            <BinaryAsk
              accept={{
                label: answerPair.accept.label,
                onChoose: () => submit({ [answerChoice.name]: answerPair.accept.value }, note),
              }}
              decline={{
                label: answerPair.decline.label,
                onChoose: () => submit({ [answerChoice.name]: answerPair.decline.value }, note),
              }}
              disabled={props.disabled}
              label={fieldTitle(answerChoice)}
            />
          </>
        ) : (
          <>
            {commentField}
            <QuestionChoiceRows
              choices={fieldChoices(answerChoice)}
              disabled={props.disabled || sending}
              label={fieldTitle(answerChoice)}
              mode="answer"
              noEnter
              onChoose={(index) =>
                void submit({ [answerChoice.name]: options[Number(index)] }, note)
              }
            />
          </>
        )}
        {answerApproval ? null : <ChoiceEvidence context={answerContext} />}
      </QuestionFrame>
    );
  }

  return (
    <QuestionFrame {...props}>
      <AskError error={props.responseError} />
      {/* Under the card's cap the fields scroll; Send and the footer stay inside the card. */}
      <AskBody>
        <AskSection className="pb-0.5">
          <FieldGroup className="gap-2.5 text-menu" ref={fieldsRef}>
            {fields.map((field) => renderField(field))}
          </FieldGroup>
        </AskSection>
      </AskBody>
      {commentField}
      <AskOptions aria-label={t`Answer`}>
        <AskButton
          disabled={props.disabled || sending}
          onClick={() => void submit(undefined, note)}
          primary
        >
          {sending ? t`Sending…` : t`Send response`}
        </AskButton>
      </AskOptions>
      <ChoiceEvidence context={askContext} />
    </QuestionFrame>
  );
}

/**
 * HS5: why CLIO let this link through, in words. A plugin's own sign-in page,
 * or a page its server serves on this computer, says which plugin vouched for it.
 */
function urlOriginTrust(payload: PendingInteraction['payload']): string | undefined {
  // The plugin's one display name ("Demo scheduler"); its ids stay out of the sentence.
  const name =
    payload?.plugin || payload?.server
      ? serverOwnerName({
          plugin: payload.plugin ?? '',
          plugin_title: payload.plugin_title,
          server: payload.server ?? '',
        })
      : '';
  switch (payload?.origin_trust) {
    case 'configured':
      return t`It is a trusted address in your settings`;
    case 'plugin_origin':
      return name
        ? t`${ph({ name })} names this address as its own`
        : t`A plugin names this address as its own`;
    case 'plugin_loopback':
      return name
        ? t`It is on this computer, served by ${ph({ name })}`
        : t`It is on this computer, served by a plugin`;
    default:
      return undefined;
  }
}

/** Explicit URL consent; nothing is opened or fetched during render. */
export function UrlConsentResponse(props: QuestionSurfaceProps) {
  const { interaction } = props;
  const url = interaction.payload?.url ?? '';
  const originTrust = urlOriginTrust(interaction.payload);
  const [navigationError, setNavigationError] = useState('');
  const [sending, setSending] = useState(false);

  const accept = async () => {
    setNavigationError('');
    const external = consumeShiftExternalLink();
    // Opened during the click; consent is sent only once the browser took the link.
    const opened = await new Promise<boolean>((resolve) => {
      openLink(url, {
        external,
        onOpened: () => resolve(true),
        onOpenError: () => resolve(false),
      });
    });
    if (!opened) {
      setNavigationError(t`The browser blocked this link. It has not been accepted.`);
      return;
    }
    setSending(true);
    try {
      await props.onResponse(interaction, {
        action: 'answer',
        metadata: { elicitation_action: 'accept' },
      });
    } catch (thrown) {
      setNavigationError(thrown instanceof Error ? thrown.message : t`The link was not accepted.`);
    } finally {
      setSending(false);
    }
  };

  return (
    <QuestionFrame {...props} formDeclines>
      {interaction.payload?.punycode_warning ? (
        <AskSection
          className="mt-1 flex min-w-0 items-center gap-1.5 text-meta text-warning"
          role="note"
        >
          <AlertTriangleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="font-medium">{t`Look-alike address warning`}</span>
          <span className="truncate text-muted-foreground">
            {t`Check both host forms before opening this link.`}
          </span>
        </AskSection>
      ) : null}
      <AskFacts
        facts={[
          { label: t`Full URL`, icon: <LinkIcon />, value: url, title: url, mono: true },
          ...(interaction.payload?.origin
            ? [
                {
                  label: t`Origin`,
                  icon: <GlobeIcon />,
                  value: interaction.payload.origin,
                  title: interaction.payload.origin,
                  mono: true,
                },
              ]
            : []),
          ...(originTrust
            ? [
                {
                  label: t`Trusted because`,
                  icon: <ShieldCheckIcon />,
                  value: originTrust,
                  wrap: true,
                },
              ]
            : []),
          ...(interaction.payload?.punycode_host
            ? [{ label: t`Decoded host`, value: interaction.payload.punycode_host, mono: true }]
            : []),
          ...(interaction.payload?.punycode_host_raw
            ? [{ label: t`ACE host`, value: interaction.payload.punycode_host_raw, mono: true }]
            : []),
        ]}
      />
      {navigationError ? (
        <AskSection className="mt-2 text-meta text-destructive" role="alert">
          {navigationError}
        </AskSection>
      ) : null}
      <AskError error={props.responseError} />
      <BinaryAsk
        accept={{
          disabled: !url,
          label: (
            <span className="inline-flex items-center gap-1.5">
              <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
              {t`Open link`}
            </span>
          ),
          name: t`Open link`,
          title: linkBrowserTooltip(),
          onChoose: accept,
        }}
        decline={{
          label: t`Decline`,
          onChoose: () =>
            props.onResponse(interaction, {
              action: 'answer',
              metadata: { elicitation_action: 'decline' },
            }),
        }}
        disabled={props.disabled || sending}
        enterAccepts
        label={t`Link`}
      />
      <ChoiceEvidence context={declaredAskContext(interaction)} />
    </QuestionFrame>
  );
}
