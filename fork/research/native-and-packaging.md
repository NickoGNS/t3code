# Native code and packaging in upstream T3 Code

Clone: `scratchpad/t3code`, origin/main `69720261214c047e583b494675ea9624bbe3a00a` (2026-11-22).
All paths below are relative to the clone root. Evidence is `path:line` from that commit unless marked GUESS.

## TL;DR

- Upstream takes Rust (and Swift and C) **only as standalone sidecar executables** that talk over stdio JSON or argv/exit codes. There is **no napi addon built from this repo** and **no Cargo workspace**: each crate under `native/` is built with its own `--manifest-path`.
- The **server** (not the desktop) spawns the resource monitor. The desktop spawns the KDE/Hyprland capture helpers, the Apple Speech helper and the Linux browser-secret helper.
- A second path already exists: **`ffi-rs` 1.3.2** (a Rust napi module from npm) is a server and desktop dependency. It loads OS libraries (`advapi32`, `kernel32`, `user32`, `libSystem`) and the prebuilt Rust file finder `@ff-labs/fff-bin-*` through `@ff-labs/fff-node`. A rust-anything `cdylib` loaded with `ffi-rs` therefore fits a pattern upstream already ships and packages.
- In the desktop app the server runs on **Electron's own Node** (`process.execPath` + `ELECTRON_RUN_AS_NODE=1`). It is not a bundled Node. The standalone CLI is a **Node SEA** pinned to `engines.node` `26.13.1`. A Tauri shell has to bring its own server runtime. The SEA CLI archive is the obvious candidate.
- Packaging is `electron-builder` 26.16.1, driven by a 4306-line `scripts/build-desktop-artifact.ts` (there is no static builder config file). Six targets: mac arm64/x64 (dmg+zip), linux x64/arm64 (AppImage+deb), win x64/arm64 (NSIS). Updates use `electron-updater` 6.8.9 with the GitHub Releases provider. Signing is Apple Developer ID + notarization and Azure Trusted Signing. All signing is optional and auto-detected from secrets.

## 1. The native/ units

| Unit | Lang | What it does | Built by | Loaded by | How |
|---|---|---|---|---|---|
| `native/resource-monitor` (`t3-resource-monitor`) | Rust 2024, deps serde, serde_json, sysinfo 0.39 | Long-lived process/CPU/memory sampler with 1 h history, protocol v3 | root `build:resource-monitor` = `cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml` (package.json:29); `build-desktop-artifact.ts:2382-2397`; release-desktop.yml:292-295 (`cargo xwin build` for Windows, cross from Linux) | **server** `apps/server/src/resourceTelemetry/NativeTelemetryClient.ts:571-602` | `ChildProcess.make(executablePath, [])` with stdin/stdout pipes, NDJSON commands and events decoded with Effect Schema (`NativeTelemetryClient.ts:319-323`); Rust side reads stdin lines (`main.rs:729-743`) and writes events with `serde_json::to_writer` (`main.rs:772`) |
| `native/kde-snap-shot` (`t3-kde-snap-shot`) | Rust, zbus 5 (blocking), png | One-shot KWin `org.kde.KWin.ScreenShot2` window capture. KDE authorizes the **installed executable** through a `.desktop` entry, so it must be a separate binary (`main.rs:1-2`, `KdeSnapShot.ts:32-44`) | `build-desktop-artifact.ts:2322-2337` (cargo build per rust target, Linux only) | **desktop** `apps/desktop/src/snapShot/KdeSnapShot.ts:46-58` | `execFile` with argv, 20 s timeout, JSON on stdout |
| `native/hyprland-snap-shot` (`t3-hyprland-snap-shot`) | Rust, wayland-client, smithay-client-toolkit, Hyprland toplevel-export protocol XML | One-shot Hyprland window capture to PNG + metadata | same as KDE (`build-desktop-artifact.ts:2322-2357`) | **desktop** `apps/desktop/src/snapShot/HyprlandSnapShot.ts:15,56` | `execFile`, JSON via `println!` (`main.rs` `emit`) |
| `native/apple-speech` (`t3-apple-speech`) | Swift 5, macOS 26 Speech framework | On-device dictation: `available`, `prepare <locale>`, `transcribe <locale> <wav>` → `{"value":…}` (`AppleSpeech.swift:1-4`) | `apps/desktop/scripts/build-apple-speech.mjs` (`xcrun swiftc -target <arch>-apple-macos26.0`, `lipo` universal, lines 44-63); called from `apps/desktop/vite.config.ts:34,46,52` and `build-desktop-artifact.ts:2489` | **desktop** `apps/desktop/src/speech/AppleSpeech.ts:91-121` | `ChildProcess.make(helper, args)`, reads stdout + exit code |
| `native/browser-secret` (`t3-browser-secret`) | C, libsecret | Linux only: reads the Chromium cookie-encryption key from Secret Service, for browser cookie import (`main.c:1-15`) | `apps/desktop/scripts/build-browser-secret.mjs` (`cc` + `pkg-config libsecret-1`, lines 16-53) | **desktop** `apps/desktop/src/preview/BrowserImport/ChromiumKeys.ts:85-92` (path from `LinuxBrowserSecret.ts:19-29`) | spawn with argv, raw secret on stdout, exit codes 2/3/4 |
| `native/libghostty-vt` | headers + `VERSION` (ghostty rev `3ff6d08f…`) | Vendored C API headers of Ghostty's VT parser. **No binary is checked in here.** | web: `apps/web/scripts/build-libghostty-wasm.sh` (Zig 0.15.2, line 13) → committed `apps/web/src/terminal/ghostty/vendor/ghostty-vt.wasm`; android: `apps/mobile/modules/t3-terminal/scripts/build-libghostty-android.sh` → `libghostty-vt.so` | **web** `apps/web/src/terminal/ghostty/runtime.ts:1` (`?url` wasm import); **mobile** JNI `GhosttyBridge.kt:5`, `CMakeLists.txt:5-23`; iOS uses a separate `GhosttyKit.xcframework` | WASM in the browser, JNI on Android. Not used by the server or desktop. |

Shared crate settings: every crate has `[profile.release] codegen-units=1, lto="thin", panic="abort", strip=true`, `edition="2024"`, `publish=false` (see each `Cargo.toml`). `.cargo/config.toml:1-6` links the MSVC CRT statically for every crate built from the repo root. `.gitignore:43` ignores `native/**/target/`.

### Path resolution (useful for a Tauri port)

- Server-side monitor lookup, in order: `T3CODE_RESOURCE_MONITOR_PATH` env, `config.resourceMonitorPath`, bundled `resource-monitor/<platform>-<arch>/`, then the `native/resource-monitor/target/{<triple>/release,release,debug}` source builds (`ResourceMonitorBinary.ts:110-145`). It is unsupported on musl Linux (`ResourceMonitorBinary.ts:90-92`).
- The desktop finds the binary (`DesktopBackendConfiguration.ts:172-204`) and passes it to the server in the bootstrap payload as `resourceMonitorPath` (`DesktopBackendConfiguration.ts:554-557`). **A Tauri host only has to supply this path. The server does the spawning.**
- Packaged layout uses electron-builder `extraResources` (`build-desktop-artifact.ts:1098-1125`): `resource-monitor/`, `kde-capture/`, `hyprland-capture/`, `gnome-extension/`, `browser-secret/` (Linux), `apple-speech/` (mac).
- The CLI SEA expects `resource-monitor/` beside the `t3` binary (`apps/server/scripts/cli.ts:179`).

### Other native code that is not under native/ (from npm)

- `ffi-rs` 1.3.2 in `apps/server/package.json:69` and `apps/desktop/package.json:30`. Uses:
  - `apps/server/src/vcs/CheckoutCloner.ts:42-55` calls macOS `clonefile` in `/usr/lib/libSystem.B.dylib`.
  - `apps/server/src/provider/antigravityUsageLimits.ts:183-200` uses `advapi32.dll` and `kernel32.dll`.
  - `apps/desktop/src/electron/WindowsForeground.ts:70-80` uses `user32.dll`.
  - `packages/shared/src/managedPolicyFile.ts:204` reads the Windows registry.
- `@ff-labs/fff-node` 0.11.0 (`apps/server/package.json:42`, used in `apps/server/src/workspace/WorkspaceSearchIndex.ts:14,43`) depends on `ffi-rs` and on optional `@ff-labs/fff-bin-<os>-<arch>` packages (pnpm-lock.yaml:15241-15251). Upstream also patches it (`patches/@ff-labs__fff-node@0.11.0.patch`, "skip per-item score FFI calls"). The packager stages the right `fff-bin-*` per target (`build-desktop-artifact.ts:1413-1435`). GUESS: fff-bin is a Rust cdylib (fff is a Rust project). Unverified here.
- `@napi-rs/keyring` (server and desktop), `node-pty` (prebuilds; Linux builds from source, `build-desktop-artifact.ts:1011-1017`), `transcribe-cpp` (`asarUnpack` of `@transcribe-cpp/**/*.{dylib,so}`, `build-desktop-artifact.ts:2840`).
- Effect: upstream already ships and signs third-party napi and FFI binaries per platform (Windows `signExts: [".node", ".dll"]`, `build-desktop-artifact.ts:3010`). A rust-anything `.node` or cdylib would ride the same staging, unpack and sign rails.

## 2. CI for native code

- `ci.yml` job `rust` (`ci.yml:560-594`): `dtolnay/rust-toolchain` stable + rustfmt, then `cargo fmt --check` and `cargo test --locked` looped over `resource-monitor kde-snap-shot hyprland-snap-shot`. It runs only when `.github/scripts/ci-changes.cjs:33` `RUST = /^native\/(resource-monitor|kde-snap-shot|hyprland-snap-shot)\//` matches.
- `ci-changes.cjs:27-29` routes `native/browser-secret` and `kde-snap-shot` to `@t3tools/desktop` and `libghostty-vt` to `@t3tools/web`.
- Fork action: add `rust/` to that RUST regex and to the `ci.yml` crate loop, or make it a Cargo workspace with one `cargo test --workspace`.
- Release: `release-desktop.yml:214-225` caches built binaries keyed on `Cargo.lock` hash. Lines 284-295 install `cargo-xwin@0.23.1` and build Windows binaries **from Linux**. Lines 893-900 run the Windows monitor on a real Windows `verify_runner`.

## 3. Release and packaging pipeline

### Builder
- `electron` 44.10.1, `electron-updater` 6.8.9, `electron-builder` 26.16.1 (`apps/desktop/package.json:26,28,41`). The desktop app version is 0.1.11 (`apps/desktop/package.json:3`).
- The config is generated in code, `scripts/build-desktop-artifact.ts:2815-3025`: `appId`, `afterPack: scripts/prepare-server-compile-cache.cjs`, `artifactName: T3-Code-${version}-${arch}.${ext}`, `extraResources`, and the per-OS blocks:
  - mac: `target: [dmg, zip]` (`:2871`), hardened runtime with entitlements generated at `:1345-1394`
  - linux: `[AppImage, deb]`, AppImage runtime pinned to toolset 1.0.3, `afterPack: scripts/linux-after-pack.ts` (`:2944-2951`)
  - win: NSIS with `differentialPackage: true` and `installer.nsh` (`:2999-3002`)
- Windows ships the server as a separate `server.asar` sidecar with `smartUnpack: false` (`:1030-1072`, `:2839`).
- Entry scripts: root `dist:desktop:*` (package.json:54-62) call `node scripts/build-desktop-artifact.ts --platform … --target … --arch …`.

### Server runtime
- **Desktop:** the server runs as `process.execPath` (the Electron binary) with `ELECTRON_RUN_AS_NODE=1`, `--bootstrap-fd 3` and extra fds 4-7 for telemetry and browser control (`DesktopBackendConfiguration.ts:549-575`). Helper workers also use `ELECTRON_RUN_AS_NODE`: `GlobalShiftShortcutProcess.ts:15`, `RegionSnapShot.ts:35`, and the CLI shim `DesktopCliShim.ts:55,77`. So the Node in the desktop is whatever Electron 44 embeds. GUESS: that Node differs from `engines.node`; not checked.
- **CLI / SSH / remote runtime:** Node single-executable (`apps/server/scripts/cli.ts:153-184`) on `engines.node` `26.13.1` (package.json:75-77), assembled by `scripts/build-cli-archive.ts` into `t3-<ver>-<os>-<arch>.tar.gz|zip` + `SHA256SUMS` for 5 targets (no macOS x64), per `docs/operations/release.md:47-51`. The `t3` npm package is only a launcher that downloads this archive (`release.md:52`).

### Update feed
- `publish: [{provider: "github", owner, repo, releaseType, channel?}]`, with the repo taken from `T3CODE_DESKTOP_UPDATE_REPOSITORY` or `GITHUB_REPOSITORY` (`build-desktop-artifact.ts:2733-2752`). Preview builds get `publish: null` (`:2852-2866`). Channels are `latest` and `nightly`, and the version regex decides which (`:2755-2757`).
- At runtime: `apps/desktop/src/updates/DesktopUpdates.ts:1302-1313`. A mock generic feed is used when `T3CODE_DESKTOP_MOCK_UPDATES` is set. An admin policy `feedUrl` overrides with a generic provider. Otherwise the app uses the GitHub feed baked into `app-update.yml`.
- Nightly discovery also reads `releases/download/update-feed/nightly.json`, maintained by `release.yml` job `update_feed` (`release.yml:1031-1079`; `release.md:468-500`).

### Signing
- macOS: `CSC_LINK`/`CSC_KEY_PASSWORD` + `APPLE_API_KEY`/`_ID`/`_ISSUER` for notarization, plus `MACOS_PROVISIONING_PROFILE` for passkeys (`release-desktop.yml:396-397,591-597`; `scripts/sign-macos.ts`). The CLI archive uses deferred notarization (`release-desktop.yml:467-494,677-696`).
- Windows: Azure Trusted Signing. On a win32 host it uses `azureSignOptions`. Off-Windows it uses `signtoolOptions.sign = scripts/lib/windows-jsign.ts` (`build-desktop-artifact.ts:3014-3024`). Secrets `AZURE_*` (`release-desktop.yml:456-461,599-605`).
- Linux: no signing step found.
- `release.md:60`: "Signing is optional and auto-detected per platform from secrets". So a private fork can ship unsigned builds.

### Platforms shipped (`release.yml:644-791`)
| Job | Runner | Target |
|---|---|---|
| desktop_mac_arm64 | blacksmith-12vcpu-macos-26 | dmg+zip, CLI archive, launch check |
| desktop_mac_x64 | blacksmith-12vcpu-macos-26 | dmg+zip |
| desktop_linux_x64 | blacksmith-32vcpu-ubuntu-2404 | AppImage+deb |
| desktop_linux_arm64 | blacksmith-16vcpu-ubuntu-2404-arm | AppImage+deb |
| desktop_win_x64 | blacksmith-16vcpu-ubuntu-2404 (verify: windows-2025) | NSIS |
| desktop_win_arm64 | blacksmith-16vcpu-ubuntu-2404 (verify: windows-11-arm) | NSIS |

`release.yml` triggers: tags `v*.*.*` (not nightly or preview), cron `8,38 * * * *` for nightly, and `workflow_dispatch` (release.yml:5-11). Other jobs: `publish_cli` (npm OIDC, :1100-1160), `publish_aur` (:1165-1173, `packaging/aur/{t3code-bin,t3code-nightly-bin}`), `build_web`/`deploy_web` (Vercel), `build_marketing`/`deploy_marketing`, `announce_discord`, and `relay_public_config` (reads Cloudflare alchemy state, :403-450).

`infra/relay` is the T3 Connect control plane (Cloudflare, alchemy). `infra/task-cache` is the Vite+ remote cache Worker (Cloudflare D1/R2). Neither is part of the desktop package.

Runner fact: `grep -ho "runs-on: …"` across workflows shows 29× `blacksmith-8vcpu-ubuntu-2404`, 15× `ubuntu-24.04`, 5× `blacksmith-12vcpu-macos-27`, and others. Blacksmith runners need a Blacksmith org install. A private fork must swap them for GitHub-hosted labels.

## 4. Workflows: keep or drop for the private fork

| Workflow | Verdict | Why |
|---|---|---|
| `ci.yml` | KEEP (trim) | lint, typecheck, test, `rust` job, `release_smoke`. Drop `mobile_native_static_analysis` if mobile is out of scope. Add `rust/` to the RUST regex. Swap runners. |
| `release.yml` + `release-desktop.yml` | KEEP (fork-adapt) | Core packaging. Drop `publish_cli`, `publish_aur`, `build_web`/`deploy_web`, marketing, `announce_discord`, the Vercel/Discord/OpenAI bits, and the 30-min cron (minutes cost). Stub `relay_public_config` (needs `CLOUDFLARE_API_TOKEN`). Set `T3CODE_DESKTOP_UPDATE_REPOSITORY` to the fork. Note: private-repo release assets are not publicly downloadable, so electron-updater's GitHub provider needs a token or a generic feed mirror (policy `feedUrl` already supports a generic feed, `DesktopUpdates.ts:1307-1312`). GUESS: unauthenticated GitHub provider fails on private repos (from general electron-updater knowledge, not verified here). |
| `windows-tests.yml` | KEEP | manual dispatch only, cheap |
| `agent-context-budget.yml` | optional | PR guard for agent docs |
| `desktop-macos-preview*.yml` | DROP (or keep the build only) | PR preview publishing via `pull_request_target` |
| `deploy-relay.yml`, `relay-preview*.yml` | DROP | Cloudflare relay infra |
| `web-preview.yml` | DROP | Vercel previews |
| `mobile-*.yml` (9 files) | DROP | EAS/TestFlight/APK, out of scope |
| `publish-aur.yml` | DROP | public AUR |
| `issue-labels`, `issue-vouch`, `pr-limits`, `pr-size`, `pr-vouch`, `stale-needs-more-info`, `thread-transfer-report` | DROP | community moderation |

Merge note: dropped workflows are still changed upstream at ~112 commits/day. Deleting them causes modify/delete conflicts on every merge. Cheaper: keep the files and disable them in the repository Actions settings, or add a fork-only `if: github.repository == 'pingdotgg/t3code'` guard. GUESS: this is the low-conflict option. Not measured.

## 5. Implications for the plan

### (a) How upstream accepts Rust
Standalone `native/<name>` crates with their own `Cargo.lock`. They are built with `--locked --release --manifest-path`, tested by a dedicated CI job, and talk to TS over stdio NDJSON validated by Effect Schema. Path resolution is env-override → bundled → `target/` dev build. Upstream's own resource monitor is the template for a server hot unit ported as a sidecar. The second shipped route is cdylib + `ffi-rs` (fff). It avoids per-call process IPC and needs no napi toolchain in the repo.

### (b) What a Tauri shell can reuse
- **resource-monitor**: reuse as is. Ship it as a Tauri sidecar binary and pass the path in the server bootstrap (`resourceMonitorPath`). Or link it in-process, which needs a lib target; today it is bin-only (`src/main.rs` only).
- **kde-snap-shot / hyprland-snap-shot**: keep them as separate executables. KDE authorizes the installed binary's identity. Tauri can bundle them the same way.
- **browser-secret (C)**: a Rust host could replace it with a Secret Service crate. GUESS: `secret-service` or `keyring` crates cover this. Not verified.
- **apple-speech (Swift)**: keep it as a sidecar. It is a plain CLI.
- **libghostty-vt**: web-only WASM. Unaffected by the shell choice.
- **Electron-only pieces a Tauri host must replace:**
  - the server spawn on Electron's Node with fds 3-7 (`DesktopBackendConfiguration.ts:549-575`). GUESS: Tauri's shell-plugin sidecar API does not pass extra fds, so a Rust `std::process`/`command-fds` spawn would be needed.
  - the `ELECTRON_RUN_AS_NODE` worker processes
  - electron-updater's `latest*.yml` feed, plus the `nightly.json` pointer logic. GUESS: Tauri's updater uses its own JSON manifest, so the release pipeline would need a second manifest.
  - `app.asar`/`server.asar` layout assumptions in `DesktopBackendConfiguration.ts`
  - the electron-builder signing hooks. Tauri bundler has its own signing config.
- **Server runtime for Tauri:** the existing SEA CLI archive is already self-contained and signed per platform. It is the natural sidecar. No macOS x64 build exists (SEA unsupported, `release.md:47`).
