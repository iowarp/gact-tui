import type { ClioRepository } from '@clio/core/v3';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { ExternalLink } from '@/components/ui/external-link';
import { formatSignInError } from '@/lib/credential-location';
import { type PreparedLink, prepareLink } from '@/lib/open-link';
import { ProviderLoginButton } from './provider-login-button';
import { useStorageSignInPoll } from './use-storage-sign-in-poll';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type Repository = Pick<ClioRepository, 'startSourceSignIn' | 'completeSourceSignIn'>;
type Flow = Awaited<ReturnType<Repository['startSourceSignIn']>>;

/** Device authorization works from either Desktop or a browser connected to a remote host. */
export function GitHubSourceAuth({
  repository,
  appUrl,
  workspaceId,
  sourceId,
  onComplete,
  purpose = 'read',
}: {
  repository: Repository;
  appUrl?: string;
  workspaceId: string;
  sourceId: string;
  onComplete: () => void;
  /** ``publish``: the sign-in is for writing to repositories the person chooses. */
  purpose?: 'read' | 'publish';
}) {
  const [flow, setFlow] = useState<Flow>();
  const poll = useStorageSignInPoll({
    flow,
    repository,
    workspaceId,
    sourceId,
    onComplete,
    onSettled: () => setFlow(undefined),
  });
  const start = useMutation({
    mutationFn: async (page: PreparedLink) => {
      poll.clearError();
      try {
        const next = await repository.startSourceSignIn(workspaceId, sourceId);
        if (!next.user_code) throw new Error(t`GitHub did not return a sign-in code. Try again.`);
        setFlow(next);
        await page.open(next.authorization_url);
      } catch (error) {
        page.cancel();
        setFlow(undefined);
        throw error;
      }
    },
  });

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label={t`GitHub sign in`}>
      <h4 className="text-sm font-medium">{t`Sign in with your GitHub account`}</h4>
      <p className="text-sm text-muted-foreground">
        {purpose === 'publish'
          ? t`Sign in with your own account. Commits are made as you, only to repositories you give the app.`
          : t`Sign in with your own account. Public repositories do not need sign-in.`}
      </p>
      {appUrl && purpose === 'publish' ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            <ExternalLink href={appUrl} className="underline">
              Choose the repositories to publish to on GitHub
            </ExternalLink>{' '}
            and return here to sign in.
          </Trans>
        </p>
      ) : null}
      {appUrl && purpose !== 'publish' && (
        <p className="text-sm text-muted-foreground">
          <Trans>
            For private repositories or saving changes,{' '}
            <ExternalLink href={appUrl} className="underline">
              choose repositories on GitHub
            </ExternalLink>{' '}
            and return here to sign in.
          </Trans>
        </p>
      )}
      {flow ? (
        <div className="space-y-3">
          <p className="text-sm">{t`Enter this code on GitHub:`}</p>
          <output
            aria-label={t`GitHub sign-in code`}
            className="block select-all rounded-md bg-muted p-3 text-center font-mono text-xl tracking-widest"
          >
            {flow.user_code}
          </output>
          <ExternalLink signIn href={flow.authorization_url} className="text-sm underline">
            {t`Open GitHub sign-in`}
          </ExternalLink>
          <p role="status" className="text-sm text-muted-foreground">
            {t`Waiting for you to approve on GitHub…`}
          </p>
          <Button variant="ghost" onClick={() => setFlow(undefined)}>
            {t`Cancel sign-in`}
          </Button>
        </div>
      ) : (
        <ProviderLoginButton
          disabled={start.isPending}
          onLogIn={(event) => start.mutate(prepareLink({ external: event.shiftKey }))}
          label={start.isPending ? t`Opening GitHub…` : t`Sign in with GitHub`}
        />
      )}
      {(start.error || poll.error) && (
        <p role="alert" className="text-sm text-destructive">
          {formatSignInError(start.error) || poll.error}
        </p>
      )}
    </section>
  );
}
