import { t } from '@lingui/core/macro';
import { forgetAccessKey, readAccessKey, storeAccessKey } from '@/lib/transport/access-key-store';
import { inTauri } from '@/lib/transport/tauri-runtime';

async function invokeCredential<T>(command: string, input: Record<string, string>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(command, input);
  } catch (error) {
    throw error instanceof Error
      ? error
      : new Error(typeof error === 'string' ? error : t`Secure credential storage is unavailable.`);
  }
}

/**
 * Read a connection token from the installed app's operating-system credential store; in a
 * browser, from this tab's storage.
 */
export async function readConnectionCredential(endpoint: string): Promise<string | undefined> {
  if (!inTauri()) return readAccessKey(endpoint);
  return (await invokeCredential<string | null>('credential_read', { endpoint })) ?? undefined;
}

/** Save a connection token where {@link readConnectionCredential} finds it. */
export async function storeConnectionCredential(endpoint: string, secret: string): Promise<void> {
  if (!inTauri()) return storeAccessKey(endpoint, secret);
  await invokeCredential('credential_store', { endpoint, secret });
}

/** Delete a connection token from where {@link storeConnectionCredential} put it. */
export async function deleteConnectionCredential(endpoint: string): Promise<void> {
  if (!inTauri()) return forgetAccessKey(endpoint);
  await invokeCredential('credential_delete', { endpoint });
}

/**
 * Read a provider API key from the desktop credential vault. The desktop host
 * reads each key from the OS at most once per launch and remembers a denied
 * read, so callers may ask on every apply without re-prompting the person.
 */
export async function readProviderCredential(
  providerId: string,
  apiBase: string,
): Promise<string | undefined> {
  if (!inTauri()) return undefined;
  return (
    (await invokeCredential<string | null>('provider_credential_read', {
      providerId,
      apiBase,
    })) ?? undefined
  );
}

/** Save a provider API key under the provider and normalized endpoint. */
export async function storeProviderCredential(
  providerId: string,
  apiBase: string,
  secret: string,
): Promise<void> {
  if (!inTauri()) return;
  await invokeCredential('provider_credential_store', { providerId, apiBase, secret });
}

/** Delete a provider API key so the provider goes back to needing one. */
export async function deleteProviderCredential(providerId: string, apiBase: string): Promise<void> {
  if (!inTauri()) return;
  await invokeCredential('provider_credential_delete', { providerId, apiBase });
}
