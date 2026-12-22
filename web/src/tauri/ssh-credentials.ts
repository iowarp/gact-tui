/** Store a pasted private key in the operating-system credential store. */
export async function storeSshIdentity(
  credentialId: string,
  privateKey: string,
): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('ssh_identity_store', { credentialId, privateKey });
}

/** Delete a stored SSH private key from the operating-system credential store. */
export async function deleteRemoteSshIdentity(credentialId: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('delete_remote_ssh_identity', { credentialId });
}

/** Purge all credentials saved by CLIO Desktop in the operating-system credential store. */
export async function purgeAllDesktopCredentials(): Promise<number> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<number>('purge_all_desktop_credentials');
}
