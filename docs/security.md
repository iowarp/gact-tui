# Credential storage

Where the workspace keeps secrets, per platform. Nothing listed here is ever
written to `localStorage`. A browser keeps the access key of a service in the
tab's `sessionStorage` (`web/src/lib/access-key.ts`): the service answers every
caller only with that key, `clio web` hands it over by a one-use link, and a
reload must not lose it. Plugin pages and MCP Apps run in origins of their own
and cannot read it.

| Secret                                | Desktop app (Windows, macOS, Linux)                                                                                                                                                                                                                                                                                                                          | Browser                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Bearer token for a remembered service | Operating-system credential store: Windows Credential Manager, macOS Keychain, or the Secret Service on Linux. Service `ai.iowarp.gact.desktop.connection`, one entry per endpoint (`desktop/src-tauri/src/credentials.rs`). Long tokens are split across entries to fit Windows' size limit (`credential_chunks.rs`). Forgetting the connection deletes it. | In the tab's `sessionStorage`; gone when the tab is closed. Another open tab of the app is given it. |
| Token for the managed local service   | Issued by the desktop supervisor for one launch and kept in memory. Its address is never remembered.                                                                                                                                                                                                                                                         | Not applicable.                                                                                      |
| Model-provider API keys               | Operating-system credential store, service `ai.iowarp.gact.desktop.provider`, keyed by provider and normalized endpoint. Removing a key deletes its entry.                                                                                                                                                                                                   | Not stored by the workspace.                                                                         |
| SSH private keys pasted into the app  | A file per identity under the app's local data directory, `ssh-identities/`, with mode `0600` on macOS and Linux. On Windows the file inherits the per-user application data directory's permissions. Not in the credential store.                                                                                                                           | Not applicable.                                                                                      |

What is kept in `localStorage`: the saved connection list (endpoint, label,
location, infrastructure reference), the managed service's display name, and
interface preferences. No secrets.

## Legacy storage

The Solid frontend used from May to August 2026 kept its backend registry,
bearer tokens included, in `localStorage` under `clio.backends.v1`. The current
app removes that key on every start (`web/src/lib/legacy-credential-storage.ts`),
so it no longer reads or keeps those tokens. Removing a `localStorage` key is not
a secure erase: the browser engine may leave the old bytes in its storage files
until it compacts them. If you used one of those releases, rotate (revoke and
reissue) the bearer tokens you saved with it.
