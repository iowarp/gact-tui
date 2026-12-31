import type { AttentionProfile } from '@clio/core/v3';
import { AdjustIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SPOTTER_PROFILE } from '@/lib/attention-profiles';
import { t, ph } from '@lingui/core/macro';

/** Edits resolved numerical assumptions; Apply reuses the existing capture. */
export function AttentionProfileEditor({
  profile,
  onApply,
  iconOnly = false,
}: {
  profile: AttentionProfile;
  onApply: (profile: AttentionProfile) => void;
  /** A frame bar's sliders icon, named "Heat profile: SPOTTER" on hover (runs-attention 08). */
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(profile);
  const update = (key: keyof AttentionProfile, value: string | number) =>
    setDraft((current) => ({ ...current, name: 'custom', [key]: value }));
  const valid =
    Number.isFinite(draft.decay_base) &&
    (draft.decay_base ?? 0) > 0 &&
    (draft.decay_base ?? 0) <= 1;
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) setDraft(profile);
      }}
    >
      <DialogTrigger asChild>
        {iconOnly ? (
          <IconButton
            icon={<AdjustIcon />}
            label={t`Heat profile: ${ph({ name: profile.name ?? '' })}`}
          />
        ) : (
          <Button variant="outline" size="xs">
            {t`Heat profile: ${ph({ name: profile.name ?? '' })}`}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[min(90dvh,calc(100dvh-var(--app-banner-offset,0px)-2rem))] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t`Attention heat profile`}</DialogTitle>
          <DialogDescription>{t`Recompute this selection from its existing capture.`}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setDraft({ ...profile, ...SPOTTER_PROFILE })}
          >
            {/* i18n-ignore: product name */}
            SPOTTER
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setDraft({
                ...profile,
                name: 'uniform-mean',
                metric: 'mean',
                weighting: 'uniform',
                direction: 'forward',
                decay_base: 0.5,
                weight_normalization: 'sum',
                block_reduction: 'sum',
                display_scaling: 'max',
              })
            }
          >
            {t`Uniform mean`}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setDraft({
                ...profile,
                name: 'decayed-max',
                metric: 'max',
                weighting: 'exponential',
                direction: 'forward',
                decay_base: 0.5,
                weight_normalization: 'sum',
                block_reduction: 'max',
                display_scaling: 'max',
              })
            }
          >
            {t`Decayed maximum`}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {(
            [
              [
                'metric',
                t`Captured values`,
                [
                  ['mean', 'Mean'],
                  ['max', 'Maximum'],
                ],
              ],
              [
                'weighting',
                t`Step weights`,
                [
                  ['uniform', 'Equal'],
                  ['exponential', 'Exponential'],
                ],
              ],
              [
                'direction',
                t`Decay starts at`,
                [
                  ['forward', t`First selected step`],
                  ['reverse', t`Last selected step`],
                ],
              ],
              [
                'weight_normalization',
                t`Weight normalization`,
                [
                  ['sum', t`Sum to one`],
                  ['none', 'None'],
                ],
              ],
              [
                'block_reduction',
                t`Source block score`,
                [
                  ['sum', 'Sum'],
                  ['mean', t`Mean per token`],
                  ['max', t`Maximum token`],
                ],
              ],
              [
                'display_scaling',
                t`Display scale`,
                [
                  ['max', t`Selection maximum`],
                  ['none', t`Raw values`],
                ],
              ],
            ] as const
          ).map(([key, label, options]) => (
            <div className="space-y-1.5" key={key}>
              <Label htmlFor={`attention-${key}`}>{label}</Label>
              <Select value={draft[key]} onValueChange={(value) => update(key, value)}>
                <SelectTrigger id={`attention-${key}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map(([value, title]) => (
                    <SelectItem value={value} key={value}>
                      {title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="attention-decay">{t`Decay base`}</Label>
            <Input
              id="attention-decay"
              type="number"
              min="0.001"
              max="1"
              step="0.05"
              disabled={draft.weighting !== 'exponential'}
              value={draft.decay_base}
              onChange={(event) => update('decay_base', event.target.valueAsNumber)}
            />
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {t`Mass stays comparable`}
            <InfoTip label={t`About attention heat and mass`}>
              {t`Heat follows this profile. Source shares and residual remain uniform mean attention mass. Maximum-based heat is not a percentage or evidence of poisoning. All selected captured steps are included, with no inferred removal of formatting tokens.`}
            </InfoTip>
          </div>
        </div>
        <DialogFooter>
          <Button
            disabled={!valid}
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            {t`Apply profile`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
