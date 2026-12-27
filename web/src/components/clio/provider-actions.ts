import type {
  LanguageModelPreset,
  ProviderAuthStart,
  ProviderHandshake,
  ProviderModelRefreshResult,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { useAuthSubject } from '@/hooks/use-auth-subject';
import {
  clearActiveDeviceSignIn,
  deviceVerificationUrl,
  setActiveDeviceSignIn,
} from '@/lib/device-sign-in';
import { prepareLink } from '@/lib/open-link';
import { translateKnownProviderErrorReason } from '@/lib/provider-availability';
import {
  clearProviderAuthFlowState,
  patchProviderAuthFlowState,
  useProviderAuthFlowState,
} from '@/lib/provider-auth-flow-store';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useDesktopHost } from '@/providers/desktop-host-context';
import { useOwnedState } from './provider-owned-state';
import {
  upsertProviderInstallJob,
  useProviderInstall,
  useSettleProviderInstall,
} from './provider-install-jobs';
import { refreshModelsWithClient } from './provider-model-refresh';
import { verifySignedInProvider } from './provider-sign-in-verify';
import { toast } from 'sonner';
import { ph, t } from '@lingui/core/macro';

/**
 * A running provider action's stage: a stable id. Its words come from
 * `providerActionStageLabel`; `verifying:<provider>` names its provider.
 */
export type ProviderActionStage =
  | 'client-checking'
  | 'client-downloading'
  | 'client-updating'
  | 'client-verifying'
  | 'client-failed'
  | 'checking'
  | 'finding-models'
  | 'install-waiting'
  | 'installing'
  | 'key-saving'
  | 'key-removing'
  | 'sign-in-opening'
  | 'sign-in-waiting'
  | 'logging-in'
  | `verifying:${string}`
  | 'loading-models'
  | 'logging-out';

const STAGE_LABELS: Record<Exclude<ProviderActionStage, `verifying:${string}`>, string> = {
  'client-checking': t`Checking client updates…`,
  'client-downloading': t`Downloading client…`,
  'client-updating': t`Updating client…`,
  'client-verifying': t`Checking updated client…`,
  'client-failed': t`Client update failed.`,
  checking: t`Checking…`,
  'finding-models': t`Finding models…`,
  'install-waiting': t`Waiting to install…`,
  installing: t`Installing…`,
  'key-saving': t`Saving your key…`,
  'key-removing': t`Removing key…`,
  'sign-in-opening': t`Opening sign-in…`,
  'sign-in-waiting': t`Waiting for you to log in…`,
  'logging-in': t`Logging in…`,
  'loading-models': t`Loading models…`,
  'logging-out': t`Logging out…`,
};

/**
 * A stage in words. Anything that is not a stage id (a client update's own
 * progress text shown in the same place) is returned as it is.
 */
export function providerActionStageLabel(stage: string): string {
  if (stage.startsWith('verifying:')) {
    const name = stage.slice('verifying:'.length);
    return t`Verifying ${name}…`;
  }
  return STAGE_LABELS[stage as keyof typeof STAGE_LABELS] ?? stage;
}

/**
 * Poll interval while a sign-in flow is pending (SPEC generic auth API).
 * Backs off from the floor to the ceiling as consecutive polls stay
 * pending -- a flow left open for minutes (a person reading the
 * verification page) should not keep hammering the status endpoint at the
 * fastest rate the whole time.
 */
const AUTH_STATUS_POLL_FLOOR_MS = 1500;
const AUTH_STATUS_POLL_CEILING_MS = 2000;
const AUTH_STATUS_POLL_BACKOFF_STEP_MS = 100;

interface ProviderActionsInput {
  presetId: string;
  apiBase: string;
  /**
   * Needed only for `saveApiKey`'s minimal apply (`provider`/`suggested_model`).
   * Every other action only needs `presetId`.
   */
  preset?: LanguageModelPreset;
}

/**
 * The ONE set of provider actions -- catalog refresh, provider check, runtime
 * install, API key save/remove, and the generic subscription/OAuth sign-in
 * flow (ALCF and the direct Codex provider both go through it) -- shared by
 * the model picker's action strip and Settings > Providers.
 *
 * A check or a completed sign-in changes what the service knows about the
 * provider, and the service retires that provider's catalog entry. The panel
 * then re-reads the catalog for exactly that provider with `refresh=true`, so
 * every open model picker shows the new truth instead of the boot snapshot.
 */
export function useProviderActions({ presetId, apiBase, preset }: ProviderActionsInput) {
  const repository = useRepository();
  const desktopHost = useDesktopHost();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  // Every result, flow and stage below belongs to the provider it was
  // produced for: an action still running when the person moves to another
  // provider settles into its own slot, never the new provider's.
  const owner = presetId;
  // A support install is a job on the agent, not this hook's: it keeps going
  // when the person moves to another provider or closes the panel, and every
  // surface reads its progress and outcome from the app-wide install store.
  const install = useProviderInstall(presetId);
  const settleInstall = useSettleProviderInstall();
  const [refreshResult, setRefreshResult, clearRefreshResults] =
    useOwnedState<ProviderModelRefreshResult>(owner);
  const [refreshNotice, setRefreshNotice, clearRefreshNotices] = useOwnedState<string>(owner);
  const [ownedHandshakeResult, setHandshakeResult, clearHandshakeResults] =
    useOwnedState<ProviderHandshake>(owner);
  const handshakeResult = ownedHandshakeResult ?? install.check;
  // Shared across every connect card for this provider and persisted in
  // sessionStorage so a pending device-code flow survives page reload.
  const sharedAuth = useProviderAuthFlowState(settings.endpoint, owner);
  const authFlow = sharedAuth.flow;
  const authLaunchError = sharedAuth.launchError ?? '';
  const authFailedReason = sharedAuth.failedReason ?? '';
  const sharedAuthStage = sharedAuth.stage as ProviderActionStage | undefined;
  const setAuthFlow = (flow: ProviderAuthStart | undefined) =>
    patchProviderAuthFlowState(settings.endpoint, owner, { flow });
  const setAuthLaunchError = (value: string) =>
    patchProviderAuthFlowState(settings.endpoint, owner, { launchError: value || undefined });
  const setAuthFailedReason = (value: string) =>
    patchProviderAuthFlowState(settings.endpoint, owner, { failedReason: value || undefined });
  const setAuthStage = (value: ProviderActionStage | undefined) =>
    patchProviderAuthFlowState(settings.endpoint, owner, { stage: value });
  // The service's own word that the provider is signed out: a state, not a failure.
  const [signedOutNotice, setSignedOutNotice, clearSignedOutNotices] =
    useOwnedState<string>(owner);
  const [authPasteValue, setAuthPasteValue, clearAuthPastes] = useOwnedState<string>(owner);
  const authPaste = authPasteValue ?? '';
  const setAuthPaste = (value: string) => setAuthPasteValue(value || undefined);
  // What the running action is doing RIGHT NOW ("Checking…", "Finding
  // models…", "Saving your key…"): the picker turns the provider's heartbeat
  // yellow and shows this text in its action strip and bottom bar until the
  // action settles. Cleared by every mutation's `onSettled`.
  const [ownedStage, setStage, clearStages] = useOwnedState<ProviderActionStage>(owner);
  const settle = { onSettled: () => setStage(undefined) };
  // Each action's mutation is keyed by its owner. When the provider changes,
  // TanStack detaches the running mutation from this observer (a changed
  // mutationKey resets it), so the running action keeps the callbacks -- and
  // the owner-bound setters -- of the provider it started for, and its error
  // is never read as the new provider's.
  const scope = connectionScope(settings);
  const actionKey = (name: string) => ['provider-action', name, scope, owner] as const;

  const invalidate = (...keys: ReadonlyArray<readonly unknown[]>) =>
    Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const configurationKey = queryKeys.languageModelConfiguration(settings.endpoint, scope);
  const modelsKey = queryKeys.providerModels(settings.endpoint, scope, presetId);
  const catalogKey = queryKeys.providerCatalog(settings.endpoint, scope);
  // Never a second live probe: every action here either just ran the
  // provider's handshake with `refresh=true` (which also marks its catalog
  // entry stale) or changed its credential (which the service retires). A
  // plain read re-discovers exactly that entry from the fresh handshake.
  const reloadCatalogEntry = async () => {
    const catalog = await repository.providerCatalog(false, undefined, presetId);
    queryClient.setQueryData(catalogKey, catalog);
  };
  const checkProvider = async () => {
    setStage('checking');
    const result = await repository.providerHandshake(presetId, { apiBase, refresh: true });
    setStage('finding-models');
    const catalog =
      result.connectivity === 'ok' && result.auth === 'ok'
        ? await repository.providerModels(presetId)
        : undefined;
    return { result, catalog };
  };
  const adoptCheck = async ({
    result,
    catalog,
  }: Awaited<ReturnType<typeof checkProvider>>): Promise<void> => {
    setStage('finding-models');
    setHandshakeResult(result);
    if (catalog) queryClient.setQueryData(modelsKey, catalog);
    await Promise.all([invalidate(configurationKey, modelsKey), reloadCatalogEntry()]);
  };
  const signedOut = async () => {
    setStage('finding-models');
    await Promise.all([invalidate(configurationKey, modelsKey), reloadCatalogEntry()]);
    setStage(undefined);
  };
  // A sign-in wait still running when the panel closes stops with it.
  const verifications = useRef(new Set<AbortController>());
  useEffect(() => {
    const running = verifications.current;
    return () => running.forEach((controller) => controller.abort());
  }, []);
  /**
   * A completed sign-in is not a usable provider yet: the agent may still be
   * installing the provider's client and verifying its models, and reports
   * it signed out meanwhile. Hold "Verifying…" until it reports ready, then
   * load its models, so the panel never falls back to Log in.
   */
  const signInComplete = async () => {
    // A name, never a phrase: translations put their own noun before it.
    const name = preset?.label ?? presetId;
    clearActiveDeviceSignIn(authFlow?.device?.user_code);
    setAuthFlow(undefined);
    setAuthPaste('');
    setHandshakeResult(undefined);
    setRefreshResult(undefined);
    setAuthFailedReason('');
    setAuthStage(`verifying:${name}`);
    const controller = new AbortController();
    verifications.current.add(controller);
    try {
      const verified = await verifySignedInProvider({
        read: async () => {
          const configuration = await repository.languageModelConfiguration(controller.signal);
          queryClient.setQueryData(configurationKey, configuration);
          return configuration.presets.find((item) => item.id === presetId);
        },
        check: () => repository.providerHandshake(presetId, { apiBase, refresh: true }),
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setAuthStage('loading-models');
      if (verified.check) setHandshakeResult(verified.check);
      await Promise.all([invalidate(configurationKey, modelsKey), reloadCatalogEntry()]);
      if (!verified.ready) {
        setAuthFailedReason(t`${name} is signed in but not ready yet. Check it again in a moment.`);
      }
    } finally {
      verifications.current.delete(controller);
      setAuthStage(undefined);
    }
  };

  const refreshModels = useMutation({
    mutationKey: actionKey('refreshModels'),
    mutationFn: async () => {
      if (!presetId) throw new Error(t`Choose a provider first.`);
      setRefreshNotice(undefined);
      return refreshModelsWithClient({
        repository,
        providerId: presetId,
        providerKind: preset?.provider,
        onStage: setStage,
      });
    },
    onSuccess: async ({ result, notice }) => {
      if (result) setRefreshResult(result);
      setRefreshNotice(notice);
      if (notice) toast.info(notice);
      await invalidate(
        modelsKey,
        configurationKey,
        queryKeys.capabilities(settings.endpoint, scope),
        catalogKey,
        queryKeys.key('provider-components', settings.endpoint, presetId),
      );
    },
    ...settle,
  });
  const handshake = useMutation({
    mutationKey: actionKey('handshake'),
    mutationFn: async () => {
      if (!presetId) throw new Error(t`Choose a provider first.`);
      return checkProvider();
    },
    onSuccess: adoptCheck,
    ...settle,
  });
  // Starts the install job and returns: the app-wide install monitor follows
  // it and runs the provider check once it finishes. A click while the
  // provider's install runs joins that job on the agent.
  const installProvider = useMutation({
    mutationKey: actionKey('installProvider'),
    mutationFn: async () => {
      if (!presetId) throw new Error(t`Choose a provider first.`);
      install.clear();
      setHandshakeResult(undefined);
      const job = await repository.startProviderInstall(presetId);
      upsertProviderInstallJob(queryClient, settings.endpoint, job);
      // An agent that predates install jobs answers when the install is done.
      if (!job.running) await settleInstall(job);
    },
  });
  const unifiedAuth = useAuthSubject(presetId ? `model:${presetId}` : '', {
    enabled: Boolean(presetId),
  });
  const unifiedStage: ProviderActionStage | undefined =
    unifiedAuth.subject?.state === 'checking'
      ? 'checking'
      : unifiedAuth.subject?.state === 'signing_in'
        ? 'sign-in-waiting'
        : undefined;
  const stage: ProviderActionStage | undefined =
    ownedStage ??
    sharedAuthStage ??
    unifiedStage ??
    (installProvider.isPending ? 'installing' : install.stage);
  const authenticate = useMutation({
    mutationKey: actionKey('authenticate'),
    mutationFn: async (
      input: 'browser' | 'device' | { method?: 'browser' | 'device'; external?: boolean } = 'browser',
    ) => {
      if (!presetId) throw new Error(t`Choose a provider first.`);
      const method = typeof input === 'string' ? input : (input.method ?? 'browser');
      setAuthStage('sign-in-opening');
      return repository.authenticateProvider(presetId, { force: true, method });
    },
    // Claimed during the person's click: where the sign-in page will open (see
    // `prepareLink`), before the request that names it returns.
    onMutate: (input) => ({
      signIn: prepareLink({ external: typeof input === 'object' ? input.external : false }),
    }),
    onError: (_error, _method, context) => {
      context?.signIn.cancel();
      setAuthStage(undefined);
    },
    onSuccess: (result, _method, context) => {
      const label = preset?.label ?? presetId ?? t`Provider`;
      setAuthFailedReason('');
      setSignedOutNotice(undefined);
      setAuthPaste('');
      patchProviderAuthFlowState(settings.endpoint, owner, { flow: result, providerLabel: label });
      setAuthLaunchError('');
      setAuthStage('sign-in-waiting');
      // Open the page the person must act on, like any link (`openLink`): the
      // authorization page, or for a device-code-only flow (GitHub Copilot) the
      // page where the code is entered. The code stays on screen; the panel's
      // link reopens the page.
      const signInPage =
        result.browser?.authorization_url ??
        (result.device
          ? deviceVerificationUrl(result.device.verification_url, result.device.user_code)
          : undefined);
      if (result.device) {
        setActiveDeviceSignIn({
          providerLabel: label,
          userCode: result.device.user_code,
          verificationUrl: signInPage ?? result.device.verification_url,
        });
      }
      if (!signInPage) {
        context.signIn.cancel();
        return;
      }
      context.signIn
        .open(signInPage)
        .catch((error: unknown) =>
          setAuthLaunchError(
            error instanceof Error ? error.message : t`Could not open the sign-in page.`,
          ),
        );
    },
  });
  const completeAuthentication = useMutation({
    mutationKey: actionKey('completeAuthentication'),
    mutationFn: async () => {
      if (!presetId || !authFlow) throw new Error(t`Start sign-in first.`);
      if (!authPaste.trim()) throw new Error(t`Paste the redirect URL or code.`);
      setAuthStage('logging-in');
      return repository.completeProviderAuthentication(presetId, {
        flowId: authFlow.flow_id,
        paste: authPaste.trim(),
      });
    },
    onSuccess: () => signInComplete(),
    // A rejected paste leaves the flow open (paste again): back to waiting.
    onError: () => setAuthStage(authFlow ? 'sign-in-waiting' : undefined),
  });
  const logout = useMutation({
    mutationKey: actionKey('logout'),
    mutationFn: async () => {
      if (!presetId) throw new Error(t`Choose a provider first.`);
      clearProviderAuthFlowState(settings.endpoint, presetId);
      setStage('logging-out');
      return repository.logoutProvider(presetId);
    },
    onSuccess: () => signedOut(),
    ...settle,
  });

  /**
   * The minimal apply for an API-key provider that is not yet the active
   * configuration (e.g. the model picker's inline key field): saves the key
   * to the desktop credential vault AND the backend's own credential store
   * (`POST .../auth {action: save_api_key}`), then verifies it with a real
   * handshake. Deliberately never calls `updateLanguageModelConfiguration`
   * (PUT /v1/providers/lm): that endpoint also BINDS the provider as the
   * active default, which saving OpenRouter's key, say, must not do to
   * whatever provider the agent is currently running. A person who wants a
   * different model or reasoning level, or to make this provider the active
   * one, still visits Settings for the full form/Apply; this only needs to
   * make the provider CHECKABLE.
   *
   * Throws (surfacing through `saveApiKey.error`, visible even in the
   * picker's compact field) on an invalid/rejected key instead of silently
   * leaving the caller to notice nothing happened -- and always resolves
   * (success or throw), so the "Saving..." state can never hang.
   */
  const saveApiKey = useMutation({
    mutationKey: actionKey('saveApiKey'),
    mutationFn: async (apiKey: string) => {
      if (!presetId || !preset) throw new Error(t`Choose a provider first.`);
      const trimmed = apiKey.trim();
      if (!trimmed) throw new Error(t`Enter an API key.`);
      const resolvedApiBase = apiBase || preset.api_base || '';
      setStage('key-saving');
      await desktopHost.storeProviderCredential(presetId, resolvedApiBase, trimmed);
      await repository.saveProviderApiKey(presetId, trimmed);
      const checked = await checkProvider();
      // Only a key the provider itself accepted counts: an unproven
      // (`deferred`) check is not a pass for a key the person just typed.
      const verified = checked.result.connectivity === 'ok' && checked.result.auth === 'ok';
      if (!verified) {
        throw new Error(
          checked.result.error
            ? translateKnownProviderErrorReason(checked.result.error, preset.label)
            : t`Couldn't verify the ${ph({ provider: preset.label })} API key.`,
        );
      }
      return checked;
    },
    onSuccess: adoptCheck,
    // A rejected key still changed what the service reports for this
    // provider: re-read it so the row settles red with the real reason.
    onError: () => Promise.all([invalidate(configurationKey, modelsKey), reloadCatalogEntry()]),
    ...settle,
  });

  /**
   * The ready-state counterpart to `saveApiKey`: clears the stored key so the
   * provider goes back to needing one. Clears the desktop vault entry, and
   * either blanks the ACTIVE configuration's key (when this preset is bound
   * as the default -- PUT is correct here, since it stays bound to the same
   * provider) or clears the backend's own credential store for it via the
   * same non-binding `clear_api_key` action `saveApiKey` uses, so a key
   * saved for a provider that was never made active can be removed too.
   */
  const removeApiKey = useMutation({
    mutationKey: actionKey('removeApiKey'),
    mutationFn: async () => {
      if (!presetId || !preset) throw new Error(t`Choose a provider first.`);
      const resolvedApiBase = apiBase || preset.api_base || '';
      setStage('key-removing');
      await desktopHost.deleteProviderCredential(presetId, resolvedApiBase);
      const configuration = queryClient.getQueryData<{ provider_id?: string; model?: string }>(
        configurationKey,
      );
      if (configuration?.provider_id === presetId) {
        return repository.updateLanguageModelConfiguration({
          provider_id: presetId,
          provider: preset.provider,
          api_base: resolvedApiBase,
          model: configuration.model || preset.suggested_model || '',
          api_key: '',
          provider_options: {},
        });
      }
      await repository.clearProviderApiKey(presetId);
      return undefined;
    },
    onSuccess: async (next) => {
      if (next) queryClient.setQueryData(configurationKey, next);
      await Promise.all([invalidate(modelsKey, configurationKey), reloadCatalogEntry()]);
    },
    ...settle,
  });

  /** Poll a started flow until the loopback callback (or device code) resolves it. */
  const authStatus = useQuery({
    queryKey: queryKeys.key('provider-auth-status', settings.endpoint, presetId, authFlow?.flow_id),
    queryFn: async ({ signal }) => {
      if (!authFlow) throw new Error(t`No sign-in flow in progress.`);
      // A flow without an id has no attempt to poll: the answer is whether the
      // provider is signed in (`signed_in`/`signed_out`).
      return repository.providerAuthStatus(presetId, authFlow.flow_id || undefined, signal);
    },
    enabled: Boolean(authFlow),
    refetchInterval: (query) => {
      if (query.state.data?.state !== 'pending') return false;
      const consecutivePending = query.state.dataUpdateCount;
      return Math.min(
        AUTH_STATUS_POLL_FLOOR_MS + consecutivePending * AUTH_STATUS_POLL_BACKOFF_STEP_MS,
        AUTH_STATUS_POLL_CEILING_MS,
      );
    },
  });
  useEffect(() => {
    const stageInFlight =
      sharedAuth.stage === 'logging-in' ||
      sharedAuth.stage === 'checking' ||
      sharedAuth.stage === 'loading-models' ||
      Boolean(sharedAuth.stage?.startsWith('verifying:'));
    const serverChecking = unifiedAuth.subject?.state === 'checking';
    if (
      preset?.is_authenticated &&
      !stageInFlight &&
      !serverChecking &&
      (sharedAuth.flow || sharedAuth.stage)
    ) {
      clearActiveDeviceSignIn(sharedAuth.flow?.device?.user_code);
      clearProviderAuthFlowState(settings.endpoint, presetId);
    }
  }, [
    preset?.is_authenticated,
    presetId,
    settings.endpoint,
    sharedAuth.flow,
    sharedAuth.stage,
    unifiedAuth.subject?.state,
  ]);

  useEffect(() => {
    if (!authFlow?.device) return;
    setActiveDeviceSignIn({
      providerLabel: preset?.label ?? sharedAuth.providerLabel ?? presetId ?? t`Provider`,
      userCode: authFlow.device.user_code,
      verificationUrl: deviceVerificationUrl(
        authFlow.device.verification_url,
        authFlow.device.user_code,
      ),
    });
  }, [authFlow?.device, preset?.label, presetId, sharedAuth.providerLabel]);

  const authStatusState = authStatus.data?.state;
  useEffect(() => {
    if (!authFlow) return;
    if (authStatusState === 'complete' || authStatusState === 'signed_in') {
      void signInComplete();
    } else if (authStatusState === 'failed' || authStatusState === 'signed_out') {
      clearActiveDeviceSignIn(authFlow.device?.user_code);
      setAuthStage(undefined);
      setAuthFlow(undefined);
      const reason = authStatus.data?.reason;
      if (authStatusState === 'signed_out') {
        // Signed out is a state, not a failed or expired attempt.
        setAuthFailedReason('');
        setSignedOutNotice(reason || t`Not signed in.`);
      } else {
        setAuthFailedReason(reason || t`Sign-in failed.`);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- signInComplete closes over authFlow/presetId by design
  }, [authStatusState, authFlow?.flow_id]);

  /**
   * Forget every local result when the person switches provider. Stable identity
   * (useCallback) so the provider-change effect below fires only when the
   * provider really changes -- never wiping the shared sign-in flow.
   */
  const reset = useCallback(() => {
    clearRefreshResults();
    clearRefreshNotices();
    clearHandshakeResults();
    clearAuthPastes();
    clearSignedOutNotices();
    clearStages();
  }, [
    clearAuthPastes,
    clearHandshakeResults,
    clearRefreshResults,
    clearRefreshNotices,
    clearSignedOutNotices,
    clearStages,
  ]);
  // A stale sign-in/check/install result from the PREVIOUS provider must not
  // leak into the newly selected one (picker submenu or Settings panel).
  useEffect(() => {
    reset();
  }, [presetId, reset]);

  return {
    authFailedReason,
    authFlow,
    authLaunchError,
    authPaste,
    authStatus,
    authenticate,
    completeAuthentication,
    handshake,
    handshakeResult,
    installProvider,
    installFailure: install.failure,
    logout,
    refreshModels,
    refreshResult,
    refreshNotice,
    removeApiKey,
    reset,
    saveApiKey,
    setAuthLaunchError,
    setAuthPaste,
    signedOutNotice: preset?.is_authenticated ? undefined : signedOutNotice,
    stage,
  };
}
