import { hubBaseUrlFromCollector, type OrgCaseReportReceipt, type WirePreviewComparison } from '@clio/core/v3';
import { EyeIcon, SendIcon, ShieldCheckIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { Textarea } from '@/components/ui/textarea';
import {
  useEffectivePolicy,
  usePreviewPolicyWire,
  useSubmitSanitizedCaseBundle,
  useTelemetryStatus,
} from '@/hooks/use-policy-telemetry';
import { ph, t } from '@lingui/core/macro';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { formatRemovedItemsSummary, redactionRuleLabel } from './policy-display-labels';
import { PolicyPayloadPreview } from './policy-payload-preview';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';

interface SanitizedCaseBundleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialSummary?: string;
  initialSessionId?: string;
}

/**
 * Opt-in sanitized case-bundle submission dialog.
 * Runs Redactor v2 via `/v1/policy/preview-wire` so the person inspects every
 * redaction count and the exact sanitized payload before uploading to the Hub.
 */
export function SanitizedCaseBundleDialog({
  open,
  onOpenChange,
  initialSummary = '',
  initialSessionId = '',
}: SanitizedCaseBundleDialogProps) {
  const effectivePolicy = useEffectivePolicy();
  const telemetryStatus = useTelemetryStatus();
  const previewMutation = usePreviewPolicyWire();
  const submitMutation = useSubmitSanitizedCaseBundle();

  const defaultHubUrl = hubBaseUrlFromCollector(
    effectivePolicy.data?.envelope?.enrollment_url?.trim() ||
      telemetryStatus.data?.collector_url?.trim() ||
      effectivePolicy.data?.envelope?.profile?.telemetry?.collector_url?.trim() ||
      '',
  );

  const [summary, setSummary] = useState(initialSummary);
  const [details, setDetails] = useState('');
  const [hubUrlOverride, setHubUrlOverride] = useState<string | null>(null);
  const [preview, setPreview] = useState<WirePreviewComparison | null>(null);
  const [receipt, setReceipt] = useState<OrgCaseReportReceipt | null>(null);

  const hubUrl = hubUrlOverride ?? defaultHubUrl;

  const summaryId = useId();
  const detailsId = useId();
  const hubUrlId = useId();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setReceipt(null);
      setHubUrlOverride(null);
    }
    onOpenChange(nextOpen);
  };

  const runPreview = async () => {
    setReceipt(null);
    const trimmedSummary = summary.trim() || t`Support case bundle`;
    try {
      const result = await previewMutation.mutateAsync({
        event_type: 'case_bundle',
        session_id: initialSessionId || undefined,
        status: 'submitted',
        summary: trimmedSummary,
        payload: {
          title: trimmedSummary,
          notes: details.trim(),
          client_version: 'web',
          org_unit: telemetryStatus.data?.org_unit ?? '',
        },
      });
      setPreview(result);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t`Could not generate sanitized preview.`,
      );
    }
  };

  const handleSubmit = async () => {
    if (!preview?.redacted_payload) return;
    try {
      const result = await submitMutation.mutateAsync({
        hubBaseUrl: hubUrl.trim() || undefined,
        payload: {
          event_type: preview.event_type,
          summary: summary.trim() || t`Support case bundle`,
          redacted_payload: preview.redacted_payload,
          client_redaction_counts: preview.redaction_rule_counts ?? {},
        },
      });
      setReceipt(result);
      toast.success(t`Sanitized case bundle received by organization Hub.`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t`Could not submit sanitized case bundle.`,
      );
    }
  };

  const ruleCounts = Object.entries(preview?.redaction_rule_counts ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );
  const hubRuleCounts = Object.entries(receipt?.redaction_rule_counts ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="flex max-h-[min(88vh,calc(100dvh-var(--app-banner-offset,0px)-2rem))] flex-col gap-4 overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t`Submit a sanitized case bundle`}</DialogTitle>
          <DialogDescription>
            {t`Opt-in diagnostic upload to your organization Hub. Secrets, personal identifiers, and local home paths are stripped before you review and again on arrival.`}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto pr-1">
          <div className="grid gap-1.5">
            <Label htmlFor={summaryId}>{t`What happened?`}</Label>
            <Input
              id={summaryId}
              onChange={(event) => {
                setSummary(event.target.value);
                setPreview(null);
              }}
              placeholder={t`Short description of the issue or workflow`}
              value={summary}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={detailsId}>{t`Diagnostic notes or error excerpt`}</Label>
            <Textarea
              className="min-h-24 font-mono text-xs"
              id={detailsId}
              onChange={(event) => {
                setDetails(event.target.value);
                setPreview(null);
              }}
              placeholder={t`Paste error messages or notes here. Emails, keys, tokens, and home paths are redacted in the preview below.`}
              value={details}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor={hubUrlId}>{t`Organization Hub address`}</Label>
            <Input
              id={hubUrlId}
              onChange={(event) => setHubUrlOverride(event.target.value)}
              placeholder={t`Leave blank to use the connected service`}
              spellCheck={false}
              type="url"
              value={hubUrl}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div className="flex items-center gap-1.5">
              <p className="text-xs text-muted-foreground">
                {t`Preview checks your notes locally so you can verify every removed item before sending.`}
              </p>
              <InfoTip label={t`About privacy check`}>
                {t`Checked by the local privacy filter (Redactor v2) before anything leaves this computer.`}
              </InfoTip>
            </div>
            <Button
              className="cursor-pointer"
              disabled={previewMutation.isPending}
              onClick={() => void runPreview()}
              size="sm"
              type="button"
              variant="outline"
            >
              <EyeIcon aria-hidden="true" className="size-3.5" />
              {previewMutation.isPending ? t`Checking…` : t`Preview what gets sent`}
            </Button>
          </div>

          {preview ? (
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusIndicator
                  icon={<ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />}
                  label={
                    ruleCounts.length
                      ? t`Removed ${ph({ items: formatRemovedItemsSummary(ruleCounts) })}`
                      : t`No personal details or secrets found`
                  }
                  tone="success"
                />
              </div>

              <PolicyPayloadPreview
                payload={preview.redacted_payload ?? {}}
                title={t`Fields that will be sent`}
              />
            </div>
          ) : null}

          {receipt ? (
            <div className="grid gap-2 rounded-lg border border-border bg-muted/40 p-3">
              <StatusIndicator
                label={t`Bundle delivered to organization Hub`}
                tone="success"
              />
              <p className="text-xs text-muted-foreground">
                {t`Receipt reference: ${ph({ id: receipt.report_id })}`}
              </p>
              {hubRuleCounts.length ? (
                <p className="text-xs text-muted-foreground">
                  {t`Also removed on arrival: ${ph({
                    summary: hubRuleCounts
                      .map(([rule, count]) => `${count} ${redactionRuleLabel(rule)}`)
                      .join(', '),
                  })}`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex flex-row items-center justify-end gap-2 border-t border-border/70 pt-3">
          <Button
            className="cursor-pointer"
            onClick={() => onOpenChange(false)}
            type="button"
            variant="ghost"
          >
            {receipt ? t`Done` : t`Cancel`}
          </Button>
          <Button
            className="cursor-pointer"
            disabled={!preview || submitMutation.isPending || Boolean(receipt)}
            onClick={() => void handleSubmit()}
            type="button"
          >
            <SendIcon aria-hidden="true" className="size-3.5" />
            {submitMutation.isPending ? t`Submitting…` : t`Submit support bundle`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
