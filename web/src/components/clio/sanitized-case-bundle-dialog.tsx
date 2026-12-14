import { hubBaseUrlFromCollector, type OrgCaseReportReceipt, type WirePreviewComparison } from '@clio/core/v3';
import { EyeIcon, SendIcon, ShieldCheckIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  useEffectivePolicy,
  usePreviewPolicyWire,
  useSubmitSanitizedCaseBundle,
  useTelemetryStatus,
} from '@/hooks/use-policy-telemetry';
import { ph, t } from '@lingui/core/macro';
import { redactionRuleLabel } from './policy-display-labels';
import { StatusIndicator } from './primitives/status-indicator';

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
      <DialogContent className="flex max-h-[88vh] flex-col gap-4 overflow-hidden sm:max-w-2xl">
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
            <p className="text-xs text-muted-foreground">
              {t`Preview runs Redactor v2 locally so you can verify every removed item before sending.`}
            </p>
            <Button
              className="cursor-pointer"
              disabled={previewMutation.isPending}
              onClick={() => void runPreview()}
              size="sm"
              type="button"
              variant="outline"
            >
              <EyeIcon aria-hidden="true" className="size-3.5" />
              {previewMutation.isPending ? t`Sanitizing…` : t`Preview sanitized bundle`}
            </Button>
          </div>

          {preview ? (
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusIndicator
                  icon={<ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />}
                  label={
                    ruleCounts.length
                      ? t`Redactor v2 sanitized sensitive fields`
                      : t`Redactor v2 verified no sensitive patterns found`
                  }
                  tone="success"
                />
              </div>

              {ruleCounts.length ? (
                <div className="flex flex-wrap gap-2">
                  {ruleCounts.map(([rule, count]) => (
                    <span
                      className="rounded-md border border-border bg-background px-2 py-0.5 text-xs text-foreground"
                      key={rule}
                    >
                      {t`${ph({ rule: redactionRuleLabel(rule) })}: ${ph({ count })}`}
                    </span>
                  ))}
                </div>
              ) : null}

              <pre className="max-h-52 overflow-auto rounded-md border border-border/70 bg-background p-2.5 font-mono text-xs leading-relaxed text-foreground">
                {JSON.stringify(preview.redacted_payload ?? {}, null, 2)}
              </pre>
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
                  {t`Hub defense-in-depth redactions: ${ph({
                    summary: hubRuleCounts
                      .map(([rule, count]) => `${redactionRuleLabel(rule)} (${count})`)
                      .join(', '),
                  })}`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className="border-t border-border/70 pt-3">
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
            {submitMutation.isPending ? t`Submitting…` : t`Submit sanitized bundle`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
