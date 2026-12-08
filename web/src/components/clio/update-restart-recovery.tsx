import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';
import { releaseTag } from '@/lib/release-version';
import { RuntimeBehindUpdate, verifyClioUpdate } from '@/tauri/clio-update-verification';
import { managedRuntimeUpdateMode, restartClio, updateManagedClio } from '@/tauri/managed-backend';
import {
  clearPendingUpdateMarker,
  readPendingUpdateMarker,
  useUpdateFlowStore,
  writePendingUpdateMarker,
  type PendingUpdateMarker,
} from '@/store/update-flow-store';

/** How long the settled "Updated to vX" store state lingers before resetting
 * to idle. Purely presentational bookkeeping (nothing waits on this timer to
 * know the update finished — that already happened via `finish()`); it only
 * stops a stale `done` step from outliving its one toast. Unit: ms. */
const DONE_STATE_LINGER_MS = 4_000;

/**
 * The app that started an update may not have been able to update its runtime
 * (a bundled installation leaves that to its signed installer, and the update
 * feed serves the lite one). Once the relaunched app reaches the target and
 * owns a runtime it can update itself, bring that runtime to the same release
 * once; the native update restarts the app, and the next verification decides.
 *
 * Resolves `true` when the catch-up installed and the app is restarting, and
 * `false` when it does not apply, so the caller reports the original error.
 */
async function catchUpRuntime(
  marker: PendingUpdateMarker,
  error: unknown,
  signal: AbortSignal,
): Promise<boolean> {
  if (!(error instanceof RuntimeBehindUpdate) || marker.runtimeCatchUp) return false;
  const mode = await managedRuntimeUpdateMode();
  if (mode === 'bundled' || mode === 'external') return false;
  signal.throwIfAborted();
  writePendingUpdateMarker({ ...marker, runtimeCatchUp: true });
  useUpdateFlowStore.getState().setStep('installing');
  try {
    await updateManagedClio(releaseTag(error.target), {
      restartApp: true,
      onProgress: (line) => useUpdateFlowStore.getState().appendLine(line),
    });
  } catch (installError) {
    // As in the install path: the runtime was stopped for the update, so
    // restart it and let verification report what is actually running.
    await restartClio().catch((restartError: unknown) =>
      console.warn('Could not restart the runtime after a failed update', restartError),
    );
    throw installError;
  }
  useUpdateFlowStore.getState().setStep('restarting');
  return true;
}

/**
 * Bridges the update flow across the one gap React state cannot survive: an
 * agent or desktop update ends by replacing the whole process
 * (`app.restart()` / `relaunch()`), which destroys every in-memory store,
 * including `useUpdateFlowStore`. This component resumes the flow from the
 * persisted marker (`readPendingUpdateMarker`) as soon as the app boots back
 * up. Verification observes the native supervisor's local runtime directly;
 * a selected remote connection cannot complete or fail a local update.
 *
 * Mount once, inside `ConnectionProvider`'s subtree. Renders nothing; pair it
 * with `UpdateRestartOverlay` for the visible blocking state.
 */
export function UpdateRestartRecovery(): null {
  const resumedRef = useRef(false);
  const settledRef = useRef(false);
  const doneTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!resumedRef.current) {
      resumedRef.current = true;
      const marker = readPendingUpdateMarker();
      if (marker) useUpdateFlowStore.getState().resume(marker.action, marker.version);
    }
    return () => clearTimeout(doneTimer.current);
  }, []);

  useEffect(() => {
    if (settledRef.current) return;
    const marker = readPendingUpdateMarker();
    if (!marker) return;
    const controller = new AbortController();
    let finished = false;
    settledRef.current = true;
    useUpdateFlowStore.getState().setStep('verifying');
    const settle = async (): Promise<'verified' | 'restarting'> => {
      try {
        await verifyClioUpdate(marker, controller.signal);
        return 'verified';
      } catch (error) {
        if (await catchUpRuntime(marker, error, controller.signal)) return 'restarting';
        throw error;
      }
    };
    void settle().then(
      (outcome) => {
        if (controller.signal.aborted) return;
        finished = true;
        if (outcome === 'restarting') return;
        useUpdateFlowStore.getState().finish(marker.version);
        clearPendingUpdateMarker();
        toast.success(
          t`${ph({ product: vocab.product })} updated to v${ph({ version: marker.version ?? '' })}`,
        );
        doneTimer.current = setTimeout(() => {
          const flow = useUpdateFlowStore.getState();
          if (flow.step === 'done' && flow.version === marker.version) flow.reset();
        }, DONE_STATE_LINGER_MS);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        finished = true;
        useUpdateFlowStore.getState().fail(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      controller.abort();
      if (!finished) settledRef.current = false;
    };
  }, []);

  return null;
}
