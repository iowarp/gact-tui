import type { NotAppliedPolicy, PermissionPolicy, Workspace } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { DeleteIcon } from '@clio/view-kit/react/icon-vocabulary';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { useRepository } from '@/hooks/use-repository';
import { ItemList, ItemRow } from './primitives/item-row';
import { RuleKindIcon } from './settings-access-rule-dialog';
import {
  inferredKind,
  isPolicyKind,
  kindLabel,
  RULE_COLUMNS,
  ruleDetails,
  ruleScope,
  ruleTarget,
} from './settings-access-rule-model';
import { RemoveConfirm } from './settings-access-rule-row';
import { SettingsGroupLabel } from './settings-row';
import { ph, t } from '@lingui/core/macro';

/** What the rule was written to do, or its own word when this app does not know it. */
function ruleAction(action: string): string {
  switch (action) {
    case 'allow':
    case 'allow_session':
    case 'allow_workspace':
      return t({ message: 'Allow', context: 'access rule action' });
    case 'ask':
      return t({ message: 'Ask', context: 'access rule action' });
    case 'deny':
      return t({ message: 'Block', context: 'access rule action' });
    default:
      return action;
  }
}

/** A field as the rule has it: its own name and value, which nothing here can put in words. */
const written = (rule: NotAppliedPolicy, field: string) => {
  const value = rule[field];
  return `${field}: ${typeof value === 'string' ? value : JSON.stringify(value)}`;
};

/**
 * Stored rules the service does not apply, because a newer version wrote something in them that
 * this one does not know. They can be removed, and are never part of the set that is saved.
 */
export function NotAppliedRules({
  rules,
  workspaces,
  onRemoved,
}: {
  rules: readonly NotAppliedPolicy[];
  workspaces?: readonly Workspace[];
  onRemoved: () => void;
}) {
  const repository = useRepository();
  const [confirmingId, setConfirmingId] = useState<string>();
  const remove = useMutation({
    mutationFn: (id: string) => repository.removePolicy(id),
    onSuccess: () => toast.success(t`Rule removed`),
    onError: () => toast.error(t`Couldn’t remove the rule.`),
    onSettled: onRemoved,
  });
  if (!rules.length) return null;
  return (
    <section aria-labelledby="rules-not-applied-heading">
      <SettingsGroupLabel>
        <span className="flex items-center gap-1.5" id="rules-not-applied-heading">
          {t`Rules not applied`}
          <InfoTip label={t`About rules not applied`}>
            {t`A newer version stored these rules. They stay as they are and apply once this version is updated. Until then, actions are decided as if they were not there.`}
          </InfoTip>
        </span>
      </SettingsGroupLabel>
      <ItemList label={t`Rules not applied`}>
        {rules.map((rule, index) => {
          const known = isPolicyKind(rule.kind);
          // A kind this app does not know keeps the service's word.
          const named = known || !rule.kind;
          const policy = {
            ...rule,
            kind: known ? rule.kind : undefined,
            metadata: {},
          } as PermissionPolicy;
          const kind = inferredKind(policy);
          const parts = [
            ruleAction(rule.action),
            named ? kindLabel(kind) : (rule.kind ?? ''),
            rule.unknown.includes('scope') ? rule.scope : ruleScope(policy, workspaces).label,
            ...(named ? ruleDetails(policy).map((detail) => detail.text) : []),
          ];
          // What a rule of an unknown kind is about: whichever pattern it has.
          const target = named
            ? ruleTarget(policy)
            : policy.path_pattern || policy.host_pattern || policy.tool_name_pattern || '*';
          const unknown = rule.unknown.map((field) => written(rule, field)).join(', ');
          return (
            <ItemRow
              {...RULE_COLUMNS}
              actions={
                <Button
                  aria-label={t`Remove unapplied rule ${index + 1}`}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-destructive"
                  onClick={() => setConfirmingId(rule.id)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <DeleteIcon aria-hidden="true" className="size-3.5" />
                  <span>{t`Remove`}</span>
                </Button>
              }
              actionsVisible
              // Why it is not applied is read whole, however long the rule's own words are.
              className="[&_[data-slot=item-row-meta]]:line-clamp-none"
              confirm={
                confirmingId === rule.id ? (
                  <RemoveConfirm
                    onKeep={() => setConfirmingId(undefined)}
                    onRemove={() => {
                      setConfirmingId(undefined);
                      remove.mutate(rule.id);
                    }}
                  />
                ) : undefined
              }
              icon={<RuleKindIcon kind={kind} />}
              key={rule.id}
              meta={
                <>
                  <span className="block">
                    {parts.map((part, at) => (
                      <span className={at ? 'ml-2.5' : undefined} key={`${at}:${part}`}>
                        {part}
                      </span>
                    ))}
                  </span>
                  <span className="block">
                    {t`Written by a newer version; not applied here. Not known: ${ph({ unknown })}`}
                  </span>
                </>
              }
              status={<StatusIndicator label={t`Not applied`} tone="inactive" />}
              title={<span className="font-mono text-menu font-normal">{target}</span>}
              wrapMeta
            />
          );
        })}
      </ItemList>
    </section>
  );
}
