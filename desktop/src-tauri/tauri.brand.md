# Tauri-native brand injection points

The **webview** (the `@clio/web` frontend) is fully brand-driven at build time via
`GACT_BRAND` (see `branding/README.md`): window title once loaded, splash, connect,
copy, accent, favicon. Nothing CLIO-specific is hardcoded in the SolidJS app.

Tauri's **native** layer, however, reads a static `tauri.conf.json` at compile time.
Tauri does not template these from env vars, so the per-brand values below are injected
by the **packaging build** (e.g. clio-agent's release pipeline) — they are NOT rewritten
by `GACT_BRAND`.

## What is brand-specific in `tauri.conf.json`

| Key                          | CLIO value (base)                       | Why it's native                                    |
| ---------------------------- | --------------------------------------- | -------------------------------------------------- |
| `productName`                | `CLIO Desktop`                          | Installer name, .app/.exe name, Start-menu entry.  |
| `identifier`                 | `ai.iowarp.clio.desktop`                | OS bundle id / single-instance key. Must be stable per brand. |
| `app.windows[0].title`       | `CLIO Desktop`                          | First-paint OS window title (before the webview sets `document.title`). |
| `bundle.shortDescription`    | `CLIO Desktop — …`                      | Installer metadata.                                |
| `bundle.longDescription`     | `CLIO Desktop is …`                     | Installer metadata.                                |
| `bundle.icon`                | `icons/*` (the CLIO app icon)           | OS app icon — a raster asset, not generated at runtime. |

## What is NOT brand-specific (must stay identical across overlays)

`app.security.csp` is a **security** setting, not a brand setting, so it is intentionally
**duplicated identically** in the base `tauri.conf.json` and every brand overlay
(`tauri.gact.conf.json`, …). Do not let an overlay drop or weaken it — a brand build with
no CSP, or a looser CSP than CLIO, would ship a less-locked shell. When you add a new
`tauri.<brand>.conf.json`, copy the `app.security` block verbatim from the base.

### connect-src rationale (why it is localhost-only)

The CSP `connect-src` is scoped to `localhost` / `127.0.0.1` (http + ws/wss) and deliberately
omits broad `http://*` / `https://*` wildcards. This does **not** break the
remote / SSH-tunneled backend feature, because the WebView never makes the cross-origin
request itself:

- **HTTP** is performed by the Rust `gact_http` command (`src/gact_http.rs`, `ureq`), which
  has no CORS/CSP layer. The WebView only `invoke`s a Tauri command.
- **SSE** is performed by the Rust `gact_sse` bridge (`src/sse_*.rs`); the WebView receives
  parsed events over Tauri IPC, it does not open an `EventSource` to the backend.
- **SSH-tunneled remotes** are exposed locally as `http://127.0.0.1:<port>`
  (`src/ssh.rs` → `ssh -L`), so even remote backends present to the app as localhost.

If a future feature genuinely needs the WebView to reach an arbitrary remote host directly
(not via the Rust bridge), widen `connect-src` to the **minimal** scheme/host set that
feature requires and update this note — do not restore the blanket `http://*` / `https://*`.

**Attached remote agent (runtime extension).** The WebView opens the code terminal and
SSH-transport WebSockets itself, so an app attached to a remote agent over HTTPS
(`GACT_URL=https://agent.example.org`) needs that one socket origin. At startup
`src/agent_origin_csp.rs` appends exactly `wss://<agent host>[:port]` to `connect-src` (in
`csp` and `devCsp`) before the runtime CSP header is built. Nothing is added for a loopback
agent (already covered) or an unparseable URL, and a plain-`http` remote gets no `ws://`
grant: it logs `reason=agent_socket_insecure_remote` and its sockets stay blocked.

## How to build a brand other than CLIO

Two supported paths:

1. **Config overlay (low-risk, implemented).** Tauri merges any number of `--config`
   files over the base. A per-brand overlay file (e.g. `tauri.gact.conf.json`, shipped
   here for the neutral profile) overrides only the brand-specific keys:

   ```sh
   cd apps
   pnpm --filter @clio/desktop tauri build \
     --config src-tauri/tauri.gact.conf.json
   ```

   The overlay also replaces the Tauri `beforeBuildCommand` /
   `beforeDevCommand` with the matching web brand scripts
   (`build:gact` / `dev:gact`), so the webview and native shell stay paired.
   Add `tauri.<brand>.conf.json` next to this file for a new brand, overriding
   `productName`, `identifier`, `app.windows[0].title`, the descriptions, and
   `bundle.icon`.

2. **Per-brand icon set.** Drop the brand's icon PNG/ICO/ICNS into a brand-specific
   `icons/` dir and point `bundle.icon` at it from the overlay. (Tauri requires real
   raster assets here; the SVG mark in `branding/<brand>/logo.svg` is the source
   to regenerate them with `pnpm tauri icon <path-to-1024.png>`.)

## clio-agent build hook (the reference brand)

clio-agent ships the **CLIO** brand, which is the base `tauri.conf.json` as-is — no
overlay needed. Its release pipeline runs:

```sh
cd apps
pnpm --filter @clio/desktop tauri:build:bundled
```

The base Tauri config invokes `pnpm --filter @clio/web build:clio`, keeping the
webview on the CLIO profile; the native config is already CLIO. No further
injection is required for CLIO. Other distributors point `--config` at their own
overlay + icons as above.

## Development Windows setup and its runtime

A release setup is paired by construction: clio-agent's `clio-bundles.yml` builds
the runtime from the released tree and versions the app from the same tag. A
development setup is paired by `scripts/pair-dev-runtime.ps1`, which
`tauri:build:bundled:windows-pack` runs before every build:

```powershell
pnpm --filter @clio/desktop tauri:build:bundled:windows-pack
```

It resolves the clio-agent ref (`CLIO_AGENT_REF`, default `develop`) to a commit,
or uses the clean HEAD of `CLIO_AGENT_SOURCE`. It then builds and packs that
tree's runtime with the tree's own `install/build-gact-runtime.ps1` and
`install/pack-gact-runtime.ps1`, once per commit. The build runs in a short
folder under `TEMP`, as CI's runs under `RUNNER_TEMP`: inside a checkout the
runtime's deepest files pass Windows' 260-character limit when long paths are
off. Only the archive, manifest and version are kept, under
`src-tauri/target/paired-runtime/<commit>`. The pack manifest records `version`
and `source_commit`, and the setup's install log names them. The app is
versioned from that runtime, X.Y.Z.N as X.Y.Z+N, exactly as a release is, so a
paired build never reports its own runtime as older. The setup carries the
archive. With `CLIO_RUNTIME_ASSET_URL` it carries only the manifest and
downloads the archive from that URL, as a release setup downloads its asset.
