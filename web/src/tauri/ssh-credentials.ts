/** Store a pasted private key in the operating-system credential store. */
export async function storeSshIdentity(
  credentialId: string,
  privateKey: string,
): Promise<string> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('ssh_identity_store', { credentialId, privateKey });
}

/**
 * Delete a stored key that no saved computer uses: one stored to test a connection whose
 * computer was then not saved. A key in use stays.
 */
export async function forgetUnusedSshIdentity(identity: string): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke<void>('ssh_identity_forget_unused', { identity });
}
