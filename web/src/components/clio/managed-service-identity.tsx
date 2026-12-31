import type { ManagedServiceDefinition } from '@clio/core/v3';
import { ActivityIcon, NetworkIcon, PackageIcon } from 'lucide-react';
import { ClioStatus } from '@clio/view-kit/react/status';
import { BrandIcon } from './brand-icon';
import { vocab } from '@/lib/brand-vocabulary';
import { managedServiceStatus } from '@/lib/managed-service-status';
import { engineId } from './managed-service-gpus';
import { t, ph } from '@lingui/core/macro';

/** Packaged provider marks, with a neutral capability icon when no vendor mark exists. */
export function ManagedServiceLogo({
  service,
}: {
  service: Pick<ManagedServiceDefinition, 'id'> & { instance_of?: string };
}) {
  const marks: Record<string, string> = { vllm: 'vllm', llama_cpp: 'llama-cpp', ollama: 'ollama' };
  const modelLogo = marks[engineId(service)];
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-lg border bg-background p-2">
      {modelLogo ? (
        <span
          className="size-6 bg-current"
          style={{ mask: `url(/provider-logos/${modelLogo}.svg) center / contain no-repeat` }}
          aria-hidden="true"
        />
      ) : service.id === 'flowcept' ? (
        <img src="/provider-logos/flowcept.png" alt="" className="size-7 object-contain" />
      ) : service.id === 'relay' ? (
        <BrandIcon className="size-7" />
      ) : service.id === 'cmf' ? (
        <NetworkIcon aria-hidden="true" className="size-5 text-primary" />
      ) : (
        <PackageIcon aria-hidden="true" className="size-5" />
      )}
    </span>
  );
}

/** Report observed readiness separately from installation and verification. */
export function ManagedServiceState({ service }: { service: ManagedServiceDefinition }) {
  const status = managedServiceStatus(service);
  return (
    <span
      data-hint={t`Running means the service is responding. Connect makes it available to ${ph({ agent: vocab.agent })}; stopping the service does not remove its configuration.`}
    >
      <ClioStatus label={status.label} value={status.value} />
    </span>
  );
}

export function VerificationState({ service }: { service: ManagedServiceDefinition }) {
  if (!service.observation?.provenance_ingesting && !service.observation?.attention_verified)
    return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-success">
      <ActivityIcon className="size-3" aria-hidden="true" />
      {service.observation.attention_verified ? t`Attention verified` : t`Provenance verified`}
    </span>
  );
}
