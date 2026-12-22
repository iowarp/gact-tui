import type { CredentialLocationInfo, McpServerDefinition } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { CredentialLocationRow } from './credential-location-row';

const MCP_UNAUTHENTICATED_STATUSES = new Set(['auth_required', 'needs_auth', 'unauthorized']);

/** Inspect the connection separately from the service inventory, without exposing process secrets. */
export function McpConnectionDetails({
  server,
  credentialLocation,
  authenticated,
}: {
  server: Pick<McpServerDefinition, 'spec' | 'transport' | 'credential_location'> & {
    status?: string;
  };
  credentialLocation?: CredentialLocationInfo;
  authenticated?: boolean;
}) {
  const effectiveCredentialLocation = credentialLocation ?? server.credential_location;
  const effectiveAuthenticated =
    authenticated ??
    (server.status && MCP_UNAUTHENTICATED_STATUSES.has(server.status) ? false : undefined);
  const spec = server.spec;
  const fields = [
    [t`Transport`, server.transport, false],
    [t`Address`, spec.url, true],
    [t`Executable`, spec.command, true],
  ].filter(
    (row): row is [string, string, boolean] => typeof row[1] === 'string' && Boolean(row[1]),
  );
  const args = Array.isArray(spec.args)
    ? spec.args.filter((item): item is string => typeof item === 'string')
    : [];
  const environment =
    spec.env && typeof spec.env === 'object' && !Array.isArray(spec.env)
      ? Object.keys(spec.env)
      : [];
  return (
    <dl className="space-y-4 text-sm">
      {fields.map(([label, value, mono]) => (
        <div className="min-w-0" key={label}>
          <dt className="font-medium">{label}</dt>
          <dd
            className={mono ? 'mt-1 truncate font-mono text-meta' : 'mt-1'}
            data-hint={mono ? value : undefined}
          >
            {value}
          </dd>
        </div>
      ))}
      {args.length ? (
        <div className="min-w-0">
          <dt className="font-medium">{t`Arguments`}</dt>
          <dd className="mt-1 min-w-0">
            <ol className="list-inside list-decimal space-y-1">
              {args.map((argument, index) => (
                <li key={index} className="truncate font-mono text-meta">
                  {argument}
                </li>
              ))}
            </ol>
          </dd>
        </div>
      ) : null}
      {environment.length ? (
        <div>
          <dt className="font-medium">{t`Process settings`}</dt>
          <dd className="mt-1 [overflow-wrap:anywhere]">
            {t`${ph({ names: environment.join(', ') })}. Values are hidden.`}
          </dd>
        </div>
      ) : null}
      {effectiveCredentialLocation ? (
        <div className="min-w-0">
          <dt className="font-medium">{t`Credentials`}</dt>
          <dd className="mt-1 min-w-0">
            <CredentialLocationRow
              authenticated={effectiveAuthenticated}
              location={effectiveCredentialLocation}
            />
          </dd>
        </div>
      ) : null}
    </dl>
  );
}
