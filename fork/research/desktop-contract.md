# Desktop contract: everything apps/desktop (Electron) provides

Clone: `t3code` scratch clone, origin/main @ `69720261` (2026-11-22). Shallow, boundary commit `49c2b447` (2026-08-22).

**Churn caveat (measured):** the shallow boundary commit `49c2b447` falls inside `--since=2026-08-22` and adds 151 desktop files (`git show --stat 49c2b447 -- apps/desktop` → "151 files changed, 45423 insertions"). Check: `git log --format=%h --since=2026-08-22 origin/main -- apps/desktop/src/preload.ts | tail -1` (run with `-n 400`) printed `49c2b4471`, so the boundary commit **is** counted. The +1 can apply only to the 151 files present at the boundary (`git show --name-only --format= 49c2b447 -- apps/desktop`), not to files added later. Example: `speech/AppleSpeech.ts` has a single commit, `285558eb` (2026-11-20), so its churn of 1 is real. Treat per-file numbers as upper bounds that may be +1. Directory totals may be +1 (apps/desktop 557 → ≥556).
Churn command per file: `git log --no-merges --since=2026-08-22 --oneline origin/main -- <file> | wc -l`. Full per-file list: `C:/Users/nicko/AppData/Local/Temp/claude/9f14d1444753faf5/2be54245-3a18-493b-8cac-da613564061c/scratchpad/desk_churn.txt` (format: churn LOC path).

Size: apps/desktop/src = 47,794 non-test TS LOC (measured with `find ... ! -name '*.test.ts' | xargs cat | wc -l`).

Difficulty scale for Tauri 2: easy (official plugin or core API), medium (core API plus glue or a custom Rust command), hard (custom per-OS native code), no-equivalent (the platform webview cannot do it).

---

## 0. Top-line answers

| Question | Answer | Evidence |
|---|---|---|
| Total bridge methods | **143** on `window.desktopBridge` (112 invoke, 20 push subscriptions `on*`, 7 `sendSync`, 4 local no-IPC). Plus **1** on `window.previewPictureInPicture` (PiP window). Plus **8** from Clerk on `__clerk_internal_electron` (5) and `__clerk_internal_electron_passkeys` (3 methods + 2 constants). App-owned total = **144**; with Clerk = **152**. | Script `scratchpad/scripts/bridge_table.py` over `apps/desktop/src/preload.ts:106-573`; output "143 / Counter({'invoke': 112, 'on (push)': 20, 'sendSync': 7, 'local (no IPC)': 4})". Clerk: https://unpkg.com/@clerk/electron@0.1.10/dist/cjs/preload/index.js (read) |
| Contract location | `packages/contracts/src/ipc.ts:1107-1250` `interface DesktopBridge`, with `preview: DesktopPreviewBridge` at `:1243`, defined at `:1328-1419`. preload ends `} satisfies DesktopBridge` (`preload.ts:573`). | read-in-source. Script diff of interface members vs preload leaves: 0 interface members missing from preload. The only 2 "extra" names (`setTailscaleServeEnabled` `ipc.ts:1181`, `preview.importBrowserCookies` `ipc.ts:1376`) are multi-line signatures the regex misparsed and are present in both. So 143 = 143. |
| Contract churn | `packages/contracts/src/ipc.ts`: 76 commits / 90d, 1450 LOC; `preload.ts` 57; `ipc/channels.ts` 42 | measured |
| IPC channels | `apps/desktop/src/ipc/channels.ts` has 145 `export const` (144 channels + `SSH_PASSWORD_PROMPT_CANCELLED_RESULT` tag). All 145 are referenced by one of the 3 bridge preloads (check loop printed "not-in-preloads: 0 of 145"). Separately, `preview/GuestProtocol.ts` defines 19 guest channels + 2 argv flags. Clerk adds 8 channels. | measured |
| Main-process IPC plumbing | One generic registrar `ipc/DesktopIpc.ts` (`ipcMain.handle` / `ipcMain.on`, 322 LOC); handlers in `ipc/DesktopIpcHandlers.ts` (194 LOC, churn 31) + 20 files in `ipc/methods/*`. | read-in-source |
| Is the web UI dependent on it? | 75 non-test files in apps/web/src reference `desktopBridge`; every sampled method has ≥1 web caller (e.g. `openExternal` 26 files, `getClientSettings` 21, `onMenuAction` 7). Callers use `window.desktopBridge?.` so web also runs without it (browser mode). Commits touching those 75 files in 90d: 1320. | measured grep |
| Server launch | Child process: `process.execPath` (the Electron binary) with `ELECTRON_RUN_AS_NODE=1` running `apps/server/dist/bin.mjs --bootstrap-fd 3`, bootstrap JSON on fd3, telemetry on fd4/5, browser-CDP relay on fd6/7. Renderer then talks to the server over HTTP + WebSocket on loopback, page loads proxied through a custom scheme. | `backend/DesktopBackendConfiguration.ts:538-585` |

---

## 1. Bridge surface (renderer ↔ main)

### 1.1 Preload files

| File | Exposes | Lines | Churn | Tauri 2 |
|---|---|---|---|---|
| `src/preload.ts` | `window.desktopBridge` (143 leaves) at `:106`; `exposeClerkBridge({passkeys:true})` at `:34`; boot side effects: legacy localStorage merge via **sync** IPC `:37-44`, mac window-controls inset CSS var via `webFrame.getZoomFactor` `:49-59`, HTML-fullscreen sync `:61-71`, PRIMARY-paste middle-click guard via **sync** IPC `:73-88` | 573 | 57 | medium overall: `initialization_script` injects a shim that maps to `invoke`/`listen`. Blockers are the sync calls (§1.3) |
| `src/preview-pip-preload.ts` | `window.previewPictureInPicture.onFrame` (push `PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL`) `:6` | 16 | 2 | easy (event listen in a second window) |
| `src/preview-pick-preload.ts` | no contextBridge. Runs in **preview guest pages** (`<webview>`): installs passkey bridge if argv flag `:11-13`, PRIMARY paste guard `:15-24`, imports `preview/PickPreload.ts` (1890 LOC, churn 25: element picker using `react-grab`, annotation, recording cursor/input; 17 guest channels imported at `PickPreload.ts:34-50`) | 24 | 3 | hard: needs `initialization_script_for_all_frames` into third-party pages plus a guest→host message path. Tauri IPC from remote origins needs capability `remote` URL config. GUESS on the exact config |
| `src/mac-permission-preload.ts` | no bridge; sends `MAC_PERMISSION_HELPER_CHANNEL` ("drag" / "finder" / "close") from a helper window `:5-6` | 16 | 2 | medium (macOS-only helper window) |

Clerk bridge (from `@clerk/electron` 0.1.10, catalog `pnpm-workspace.yaml:39`), read from https://unpkg.com/@clerk/electron@0.1.10/dist/cjs/preload/index.js:
- `__clerk_internal_electron.tokenCache.{getToken,saveToken,clearToken}` and `.oauthTransport.{getRedirectUrl,open}`: 5 invoke.
- `__clerk_internal_electron_passkeys.{create,get,capabilities}` plus `electronMajor` and `platform`: 3 invoke.
- Main side: `app/DesktopClerk.ts:1,96` `createClerkBridge(... passkeys: true)` (churn 18). Token storage: `app/ClerkTokenStore.ts` (electron-store, churn 1).
- Native passkey binaries `@clerk/electron-passkeys-{darwin,win32}` are staged by `scripts/build-desktop-artifact.ts:1482-1490`.
- Web usage: `apps/web/src/components/clerk/ElectronManagedAuthShell.tsx` (+ `electronPasskeys.test.ts`) reference `@clerk/electron` or the internal globals. A grep for `@clerk/electron` / `__clerk_internal_electron` over apps/web/src + packages found 2 files.
- Tauri: **hard**. The renderer's Clerk Electron integration expects these globals. You must reimplement 8 handlers in Rust and shim the globals, or switch to Clerk web plus system-browser OAuth with a deep link. GUESS: WebView2 supports WebAuthn natively, but WKWebView needs entitlements and an associated domain.

### 1.2 Bridge methods by group (full per-method table in Appendix A)

| Group | Count | Channels → main handler file | Backing Electron/Node feature | Tauri 2 difficulty |
|---|---|---|---|---|
| Branding/locale/platform/telemetry flag | 6 (`getAppBranding`, `getRelayTelemetryEnabled`, `getSystemLocale`, `getPreferredSystemLanguages`, `getClientPlatform`, `getPrimaryPasteEnabled`) | mostly sendSync; `ipc/methods/window.ts` | `app.getLocale`, preferred languages | easy, but **sync** → bake into init script |
| File path from DOM File | 1 `getPathForFile` | local `webUtils.getPathForFile` `preload.ts:118` | Electron-only | **medium**: Tauri gives paths only through its own drag-drop event, not from a DOM `File`. Web callers (3 files) must change |
| Zoom | 1 `getWindowZoomFactor` | local `webFrame` `preload.ts:322` | — | easy (track zoom set via Rust `Webview::set_zoom`) |
| Notifications badge | 2 | `ipc/methods/notificationBadge.ts:30` `setOverlayIcon` (Win), `:37` `app.setBadgeCount` | — | medium. GUESS: Tauri 2 window has badge-count and overlay-icon APIs |
| Trackpad scroll begin/end | 2 | `window/DesktopWindow.ts:838` (macOS scroll-touch events) | Electron mac-only event | hard (NSEvent monitor via objc2) |
| Window reveal / fullscreen / quit-hold / menu | 6 (`revealWindow`, `getWindowFullscreenState` sync, `onWindowFullscreenStateChange`, `onQuitShortcut`, `onMenuAction`, `pasteAsText`) | `window/DesktopWindow.ts:809-822` uses `webContents.on("before-input-event")` + `setIgnoreMenuShortcuts` for Cmd-Q hold (`window/QuitHold.ts`) | — | medium: no `before-input-event` in Tauri; quit-hold must move into renderer JS or a menu accelerator |
| Local environment / bootstrap | 5 | `ipc/methods/localEnvironment.ts`; `getLocalEnvironmentBootstraps` and `getLocalEnvironmentEnabled` are **sync** | gives renderer `httpBaseUrl/wsBaseUrl` (`ipc.ts:380-396`) | easy logic, **sync** blocker |
| Client settings | 2 | `ipc/methods/clientSettings.ts`; `settings/DesktopClientSettings.ts` | JSON file | easy |
| SnapShot (screen/window capture) | 13 incl. `onSnapShotEvent` | `ipc/methods/snapShot.ts` (241, churn 4); `snapShot/DesktopSnapShot.ts` (1806, churn 24) | `globalShortcut` `:745,1344`; `desktopCapturer.getSources` `:374,533`; `systemPreferences.getMediaAccessStatus/isTrustedAccessibilityClient` `:368-423`; `screen` `:685`; transparent always-on-top overlay `snapShot/SnapShotTransition.ts:107-126`; Linux D-Bus portal/GNOME/KDE/Hyprland/Niri helpers (dbus-next) + Rust helpers in `native/*-snap-shot`; xa11y accessibility workers | hard (global-shortcut plugin is easy; capture needs ScreenCaptureKit / Windows.Graphics.Capture crates; Linux helpers already native and reusable) |
| Connection catalog | 2 | `ipc/methods/connectionCatalog.ts`; `app/DesktopConnectionCatalogStore.ts` uses `safeStorage` | `safeStorage` | medium (keyring crate); migrating existing safeStorage blobs is hard (§2 #18) |
| SSH | 10 | `ipc/methods/sshEnvironment.ts` (217); `ssh/*` | Node child processes + `@t3tools/ssh`; password prompt window (`ssh/DesktopSshPasswordPrompts.ts`) | Node-only logic: easy in a Node sidecar, hard as a Rust rewrite |
| Server exposure / Tailscale | 4 | `ipc/methods/serverExposure.ts`; `backend/DesktopServerExposure.ts` (644) | Node net/os | Node-only, sidecar-easy |
| WSL | 4 | `ipc/methods/wsl.ts`; `wsl/*` (1911 LOC, churn 38) | `wsl.exe` child process | Node-only, sidecar-easy |
| Dialogs / pickers / theme | 5 (`pickFolder`, `toLocalBackendPath`, `pickProjectFavicon`, `pickThemeFiles`, `setTheme`) | `electron/ElectronDialog.ts` (`showOpenDialog`, `showMessageBox`, `showErrorBox`), `electron/ElectronTheme.ts` (`nativeTheme.themeSource` `:41-84`) | — | easy (dialog plugin; window theme) |
| Context menu | 1 `showContextMenu` | `electron/ElectronMenu.ts:214-263` `Menu.buildFromTemplate().popup` (zoom-adjusted coordinates `:103`) | — | easy-medium (Tauri menu + popup) |
| Provider auth callbacks | 2 | `ipc/methods/providerAuth.ts`; `app/CodexAuthCallback.ts` | deep link + `shell.openExternal` | easy (deep-link + opener plugins) |
| File drag-out | 1 `startFileDrag` | `ipc/methods/fileDrag.ts:30` `webContents.startDrag` | — | medium (community drag plugin. GUESS) |
| openExternal / readMedia / system settings / permissions | 4 | `electron/ElectronShell.ts:86-102` (`shell.openExternal`, `clipboard.writeText`); `ipc/methods/window.ts` | `checkSystemPermission`/`openSystemSettings` = macOS privacy panes | easy (opener, clipboard); permission panes medium |
| Apple Speech | 3 | `ipc/methods/appleSpeech.ts`; `speech/AppleSpeech.ts` (191, churn 1) uses a Swift helper built by `scripts/build-apple-speech.mjs` from `native/apple-speech` | macOS helper binary | easy (keep helper as sidecar) |
| restartAudioService / probeRemoteEditors | 2 | `electron/ElectronAudio.ts` (62) / window.ts | Chromium audio service restart | `restartAudioService` no-equivalent (system webviews have no restartable Chromium audio service); probe easy |
| Updates + CLI command | 6 + 4 (`getUpdateState`, `setUpdateChannel`, `checkForUpdate`, `downloadUpdate`, `installUpdate`, `onUpdateState`, ... `cliCommand.*`) | `ipc/methods/updates.ts`, `updates/DesktopUpdates.ts` (1469, churn 35), `electron/ElectronUpdater.ts:7,107` (`autoUpdater`, `AppImageUpdater`, feed + channels); `app/DesktopCliCommand.ts` | electron-updater | medium: tauri-plugin-updater (https://v2.tauri.app/plugin/updater/, read) uses its own signed manifest. State machine (`updates/updateMachine.ts`) ports; feed and installer formats change |
| Web links / app activation | 5 | `ipc/methods/webLinks.ts`, `app/DesktopWebLinks.ts`, `app/DesktopAppActivation*.ts` | `open-url`, `second-instance`, `open-file`, default-browser role (`app/DesktopClerk.ts:129-138,237`) | medium: deep-link + single-instance plugins (official, listed on https://v2.tauri.app/plugin/). Default http/https **browser** registration needs installer config. GUESS |
| **Preview (embedded browser)** | **52** | `ipc/methods/preview.ts` (589, churn 23) → `preview/Manager.ts` (4201 LOC, **churn 75**, hottest desktop file) | see §2 #1-#7 | **hard / no-equivalent** |

(Group counts sum to 143 and match Appendix A.)

### 1.3 Synchronous IPC (Tauri blocker, plan-critical)
Tauri has no synchronous renderer→host IPC. All Tauri `invoke` calls are async; GUESS, consistent with the Tauri commands model. There are 9 sync sites:
- 7 bridge methods use `ipcRenderer.sendSync`: `getAppBranding` `preload.ts:108`, `getRelayTelemetryEnabled` :115, `getSystemLocale` :141, `getPreferredSystemLanguages` :145, `getLocalEnvironmentBootstraps` :151, `getLocalEnvironmentEnabled` :160, `getWindowFullscreenState` :321.
- 2 calls run at preload load time: `TAKE_LEGACY_LOCAL_STORAGE_CHANNEL` :38 and `GET_PRIMARY_PASTE_ENABLED_CHANNEL` :76.
- Fix without touching apps/web: compute the values in Rust before window creation and inject them as a JSON literal through `initialization_script`. Per docs.rs `WebviewBuilder::initialization_script` (read), it runs "before the HTML document has been parsed and before any other script included by the HTML document is run". Mutable values (fullscreen, local-env enabled) then need a cached copy updated by events.

---

## 2. Electron-only features used

| # | Feature | Where (path:line) | Churn | Tauri 2 difficulty + reason |
|---|---|---|---|---|
| 1 | **`<webview>` tag** for the embedded preview browser | Enabled at `window/DesktopWindow.ts:496` (`webviewTag: true`); guest prefs forced at `:630-633`. Rendered **in apps/web**: `apps/web/src/browser/HostedBrowserWebview.tsx` (462 LOC, churn 24, `ElectronWebview` ref `:50,87`) and `apps/web/src/components/preview/PreviewView.tsx` (1204, churn 46). Registered via `preview.registerWebview(tabId, webContentsId)`. Guest `ipc-message` literal `POINTER_DOWN_HOST_CHANNEL` is mirrored in web (comment in `preview/GuestProtocol.ts`) | 48 (DesktopWindow) | **hard**. Tauri child webviews are behind the `unstable` crate feature: docs.rs WebviewBuilder says "Available on crate feature `unstable` only"; API `Window::add_child(builder, position, size)`. They are native overlays, not DOM elements, so web must report bounds and z-order. This puts the hardest port work in apps/web, the highest-churn app |
| 2 | WebContentsView / BrowserView | not used (0 files) | — | n/a |
| 3 | **CDP debugger on guests** (`webContents.debugger`) | `preview/Manager.ts:1145,2136-2144,2553,2595,2821` (`Emulation.*`, `Runtime.*`, generic relay); `preview/CdpRelay.ts` (330, churn 10: "Electron allows one debugger per webContents; share the manager's attachment"); `preview/DesktopBrowserHost.ts` (713, churn 19). Server side: `apps/server/src/preview/DesktopBrowserChannel.ts` (290, churn 12: "Playwright needs a CDP WebSocket; the secret loopback endpoint relays desktop debugger frames over bootstrap fds"), consumed by `ServerBrowser.ts:584` | 75+10+19 | **Windows: hard but possible.** WebView2 has `CoreWebView2.CallDevToolsProtocolMethodAsync(methodName, parametersAsJson)` (https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.calldevtoolsprotocolmethodasync, read), reachable through Tauri's platform-webview handle. Event receiver API is GUESS. **macOS/Linux: no-equivalent** (WKWebView and WebKitGTK expose no CDP; GUESS from platform knowledge). Fallback: a bundled Chromium (CEF or Playwright's Chromium) for the agent browser |
| 4 | Guest webContents ops | `findInPage`, `stopFindInPage`, `setAudioMuted`, `isCurrentlyAudible`, `capturePage` (×3), `sendInputEvent`, `insertText`, `executeJavaScriptInIsolatedWorld`, `setBackgroundThrottling`, `setWindowOpenHandler`, `reloadIgnoringCache`, `openDevTools`, `setZoomFactor` (grep counts over Manager/DesktopBrowserHost/CdpRelay/GuestInput/FaviconCapture) | 75/19/6 (Manager/DesktopBrowserHost/GuestInput) | Per OS. Windows: most via WebView2 CDP (medium-hard). macOS/Linux: find-in-page, mute, isolated worlds and input injection are hard or no-equivalent; `capturePage` maps to WKWebView snapshot via objc (hard). navigate/back/forward/reload/zoom are easy core API |
| 5 | Per-environment session partitions, cookie/cache control, permission handlers | `preview/BrowserSession.ts:23` (`persist:t3code-preview-` partitions), `:655,677` (`setPermissionRequestHandler/CheckHandler`); `preview/Manager.ts:3424` `setDisplayMediaRequestHandler` (recording) | 22 | medium-hard: Tauri `WebviewBuilder` has `data_directory`, `incognito`, `on_permission_request` (docs.rs, read). macOS data-store isolation needs macOS 14+ (GUESS). No display-media request handler (no-equivalent) |
| 6 | Browser cookie import (Chrome/Firefox/Safari) | `preview/BrowserImport/*` (Sources.ts 763, ChromiumCookies 317, ChromiumKeys 275 using `@napi-rs/keyring` `:59-63` + DPAPI via a script `:135-185`, Safari, Firefox) | 14/11/9 | read side is Node-only; **writing into the webview cookie store** is medium (WebView2 CookieManager / WKHTTPCookieStore) |
| 7 | Loopback tunnel / port forward for remote environments | `preview/LoopbackTunnel.ts` (633) | 3 | Node-only, sidecar-easy |
| 8 | Multiple windows | main `window/DesktopWindow.ts:478`; splash `:1104` (data URL `:1137`); startup recovery `app/DesktopStartupRecovery.ts:298`; mac permission helper `permissions/MacPermissionHelper.ts:100-116`; PiP `preview/Manager.ts:3171`; SnapShot transition overlay `snapShot/SnapShotTransition.ts:107` (transparent, alwaysOnTop) | 48/6/6/75/7 | easy-medium (WebviewWindowBuilder transparent / always_on_top; macOS transparency may need `macos-private-api`. GUESS) |
| 9 | Picture-in-Picture | Custom always-on-top BrowserWindow fed frames (`preview/Manager.ts:170-199,600-603`; `preview-pip-preload.ts`), not the HTML PiP API | 75 | medium (second window + event stream). Frames come from the CDP screencast, so it inherits #3 |
| 10 | Tray | **not used** (0 files match `Tray`) | — | n/a |
| 11 | Application menu + context menus | `window/DesktopApplicationMenu.ts` (453, churn 18); `electron/ElectronMenu.ts:194-263` | 18/11 | easy (Tauri menu API) |
| 12 | Global shortcuts | only `snapShot/DesktopSnapShot.ts:745,751,869,1344`; plus macOS modifier-pair / global-shift helper processes `snapShot/MacModifierPairShortcutProcess.ts`, `GlobalShiftShortcutProcess.ts` | 24 | easy (global-shortcut plugin, listed on https://v2.tauri.app/plugin/); modifier-only shortcuts hard (helpers are already separate processes) |
| 13 | Deep links / protocol handlers / single instance | Schemes `t3code`, `t3code-dev` + http/https Viewer role (`scripts/build-desktop-artifact.ts:2904-2914,2957-2962`); `setAsDefaultProtocolClient` `electron/ElectronApp.ts:202-208`; `requestSingleInstanceLock` `:167`; `second-instance`/`open-url`/`open-file` `app/DesktopClerk.ts:129,138,237`; Linux handler `app/DesktopLinuxUrlHandler.ts` (374, churn 17) | 9/18/17 | easy-medium (deep-link + single-instance plugins exist) |
| 14 | Custom app scheme that serves the UI and proxies to the backend | `electron/ElectronProtocol.ts:111-135` `registerSchemesAsPrivileged` (standard, secure, fetch, CORS, stream, codeCache); `:259-273` `protocol.handle` serves `assetDirectory` (`:208-242`) or **proxies to the backend origin** with `net.fetch` + CSP (`:160-206`) | 18 | medium (Tauri async URI-scheme protocol). The **origin changes**, so localStorage and IndexedDB move to a new origin and need another migration (`app/chromiumLocalStorage.ts` 435 LOC and `DesktopLegacyLocalStorage.ts` already exist for this kind of move) |
| 15 | Permissions (macOS TCC) | `systemPreferences` in `snapShot/DesktopSnapShot.ts:368-423`; `permissions/MacPermissions.ts`, `MacSettingsWindow.ts` (child_process), `MacPermissionHelper.ts` (drag-to-Settings helper window + `startDrag`) | 6 | hard (objc2 calls for TCC status; helper window fine) |
| 16 | Clerk passkeys / WebAuthn | App: `@clerk/electron` + `@clerk/electron-passkeys` (§1.1). Preview guests: `electron-webauthn` 1.3.1 (`preview/PasskeyBackendMac.ts:15`, `PasskeyBridge.ts:1`, `Passkeys.ts:115-133`: macOS + packaged + entitlement only), via guest channels `PASSKEY_CREATE/GET` | 18/3/3/4 | hard (native ceremony in Rust via objc2 AuthenticationServices; Windows webauthn.dll) |
| 17 | `@napi-rs/keyring` | only `preview/BrowserImport/ChromiumKeys.ts:59` (reads Chrome Safe Storage key) | 9 | easy (`keyring` crate) or keep in sidecar |
| 18 | `safeStorage` | `electron/ElectronSafeStorage.ts:73-94` (`isEncryptionAvailable`, `encrypt/decryptString`, `getSelectedStorageBackend`); used by `DesktopConnectionCatalogStore`, `DesktopUserData`, `settings/DesktopSavedEnvironments.ts`; `linuxSecretStorage.ts` | 6 | medium for new storage. **Decrypting existing blobs** needs Chromium's os_crypt scheme: hard, but `ChromiumKeys.ts` already reads that scheme for browsers |
| 19 | `dbus-next` | Linux only: `electron/LinuxColorScheme.ts`, `snapShot/{GnomeCaptureSetup,linuxCaptureSession,LinuxSnapShot,NiriCaptureShortcut,PortalCaptureShortcut}.ts` | 1-4 | medium (`zbus` crate) or sidecar |
| 20 | `ffi-rs` | Windows registry for managed policy `app/DesktopManagedPolicy.ts:50`; foreground-window APIs `electron/WindowsForeground.ts:70-116` (kernel32/user32) | 2/3 | easy (`windows` crate; simpler in Rust) |
| 21 | `playwright-core` | **0 imports in apps/desktop/src**. It is only a packaging external so the bundled server can load it: `scripts/lib/desktop-external-packages.ts:10`. Real user: `apps/server/src/preview/ServerBrowser*.ts` | 5 | n/a for the shell; ships with the Node server sidecar |
| 22 | `electron-updater` | `electron/ElectronUpdater.ts:7` (`autoUpdater`, `AppImageUpdater`), `setFeedURL` `:107`; `before-quit-for-update` `electron/ElectronApp.ts:239`; publish config `build-desktop-artifact.ts:2851-2865` | 10 | medium (updater plugin; new manifest + signing key; channel logic reusable) |
| 23 | `electron-store` | `app/ClerkTokenStore.ts` only | 1 | easy (store plugin or JSON) |
| 24 | snapShot | see §1.2; `snapShot/` total 6,885 LOC, 41 commits | 41 | hard (capture + overlay + per-desktop-environment helpers; Linux helpers already Rust in `native/`) |
| 25 | speech | `speech/AppleSpeech.ts` (Swift helper process) | 1 | easy (sidecar binary) |
| 26 | ssh | `ssh/DesktopSshEnvironment.ts` (222, churn 15), `DesktopSshPasswordPrompts.ts` (485) | 24 dir | Node-only, sidecar-easy; prompt UI medium |
| 27 | wsl | `wsl/DesktopWslEnvironment.ts` (1352, churn 24) etc.; WSL runtime tarball bundled (`build-desktop-artifact.ts:1092`) | 38 dir | Node-only, sidecar-easy |
| 28 | telemetry | `telemetry/DesktopTelemetryPublisher.ts` (431, churn 11) → server over fd4/5; `powerMonitor` events + idle state `electron/ElectronPowerMonitor.ts:34-84`; `telemetry/DesktopRendererHistory.ts` | 19 dir | medium (power events need per-OS code; GUESS no core Tauri API) |
| 29 | Window chrome | macOS `titleBarStyle:"hiddenInset"` + `trafficLightPosition` `window/DesktopWindow.ts:328-329`; Win/Linux `titleBarStyle:"hidden"` + **`titleBarOverlay`** (native caption buttons over web content) `:337-360` | 48 | medium: no Windows titleBarOverlay in Tauri, so caption buttons must be drawn in HTML. macOS overlay title bar exists (GUESS on traffic-light positioning support) |
| 30 | Misc Electron app APIs | `app.setPath/setAppUserModelId/setDesktopName/commandLine.appendSwitch` `electron/ElectronApp.ts:181-232`, `app/DesktopEarlyElectronStartup.ts:190` (Chromium switches); `nativeTheme`; `screen`; `clipboard`; `dialog`; `webContents.startDrag` | 9/7 (ElectronApp/DesktopEarlyElectronStartup) | mostly easy. Chromium switches: no-equivalent (WebView2 takes extra browser args, Windows only) |

Electron adapter vs Node-only logic (grade separately; LOC/commit counts measured per directory):
- True Electron adapter: `src/electron/*` = 2,669 LOC (56 commits) + `window/` 2,010 (65) + `preview/` 12,820 (149) + `ipc/` 3,000 (82) + `permissions/` 405 (9).
- Node-only parts that run unchanged in a Node sidecar: `backend/` 3,699, `ssh/` 707, `wsl/` 1,911, `shell/` 835, `settings/` 1,188, most of `updates/` 3,010, plus `preview/BrowserImport` and `LoopbackTunnel`.

---

## 3. How the desktop launches and talks to the server

1. Entry `dist-electron/boot.cjs` (`apps/desktop/package.json` `main`), built from `src/boot.ts` + `src/main.ts` (vite entries `apps/desktop/vite.config.ts:76,112,125,137,151,160`).
2. Backend spawn (`backend/DesktopBackendConfiguration.ts:561-585`, primary instance):
   - `executablePath: process.execPath` (the Electron binary acting as Node) with `ELECTRON_RUN_AS_NODE: "1"` (:574).
   - Args: `[--require compileCache.cjs] <backendEntryPath> --bootstrap-fd 3`.
   - `backendEntryPath = <serverRoot>/apps/server/dist/bin.mjs` (`app/DesktopEnvironment.ts:210`). On **Windows packaged builds, serverRoot is `resources/server.asar`** (`DesktopEnvironment.ts:168`; `build-desktop-artifact.ts:1031,1069`). Plain Node cannot read asar, so a Tauri sidecar must ship an unpacked tree.
   - Bootstrap JSON on fd3 (`mode:"desktop"`, port, host, t3Home, `desktopBootstrapToken/Secret`, tailscale, observability) (:538-559).
   - Extra pipes: `desktopTelemetryFd: 4`, `desktopTelemetryControlFd: 5`, `desktopBrowserFd: 6`, `desktopBrowserControlFd: 7` (:549-553), wired as `additionalFds` (`backend/DesktopBackendManager.ts:451-491`). The server reads them in `apps/server/src/cli/config.ts:394-397`.
   - WSL variant: `wsl.exe` with `bootstrapDelivery: "stdin"` (:692-705). In stdin mode `additionalFds` is not passed (`DesktopBackendManager.ts:452,491`), so WSL backends **run without the telemetry/browser fds**. This is a working precedent for a launch without extra fds.
3. Readiness: HTTP poll of `BACKEND_READINESS_PATH` on `httpBaseUrl` (`DesktopBackendManager.ts:348-381`), loopback `http://127.0.0.1:<port>` (`DesktopBackendConfiguration.ts:669-671`).
4. Renderer ↔ server: the renderer gets `{httpBaseUrl, wsBaseUrl}` from `getLocalEnvironmentBootstraps()` (sync; types at `ipc.ts:380-396`; consumed by `apps/web/src/connection/desktopLocal.ts:46-58`), then speaks HTTP + WebSocket directly. Page loads go through the custom scheme, which serves assets or proxies to the backend (`electron/ElectronProtocol.ts:160-206,259-273`). Bearer token via `getLocalEnvironmentBearerToken` (`backend/DesktopLocalEnvironmentAuth.ts`).
5. Multiple backends: `backend/DesktopBackendPool.ts` (427, churn 18).

Tauri 2 implications:
- **Node must ship as a separate sidecar.** There is no `ELECTRON_RUN_AS_NODE` equivalent. This adds tens of MB, which offsets part of Tauri's size win (GUESS on size).
- **Fds 3-7 from a Rust parent:** on Unix, doable with `pre_exec` + dup2 or a crate like `command-fds` (GUESS). On **Windows, Node sees fds >2 only through libuv's CRT-fd inheritance** (`STARTUPINFO.lpReserved2`). A Rust parent would need to emulate that, or the protocol must move to stdin + named pipes / loopback sockets, which changes the upstream server contract. GUESS, unverified.
- Lowest-churn design (GUESS, a proposal): keep the Effect desktop main (`apps/desktop/src` minus `electron/`) running as a **Node "desktop-host" sidecar** that spawns the server exactly as today. Tauri becomes a thin window/webview/menu shell that forwards bridge calls to that sidecar.

---

## 4. Packaging (electron-builder)

There is no static builder config. It is generated in code: `scripts/build-desktop-artifact.ts` (4,306 LOC, **churn 60**), `createBuildConfig` at `:2804-3029`, `appId com.t3tools.t3code` (`:66`), electron-builder 26.16.1 (`apps/desktop/package.json`).
- Targets: mac dmg+zip (`:2871`), Linux AppImage+deb (`:2951`), Windows nsis with differential package + `installer.nsh` (`:3002-3005`). Defaults at `:162-174`.
- `asar` + `asarUnpack` (Windows: native globs; else `@transcribe-cpp` dylibs) `:2838-2840`.
- `extraResources` `:2841-2848`: Windows `server.asar` sidecar, Linux capture helpers + browser-secret, mac apple-speech, WSL runtime tarball.
- `afterPack`: `scripts/prepare-server-compile-cache.cjs` `:2821`; Linux `scripts/linux-after-pack.ts` `:2949`.
- macOS Info.plist usage strings (camera, mic, screen capture, speech, calendars, local network) + `CFBundleDocumentTypes` for the default-browser role `:2874-2903`; passkey entitlements + provisioning profile `:2916-2921`, `:1315-1385`.
- Signing: macOS `scripts/sign-macos.ts` `:2915`; Windows Azure Trusted Signing or jsign `:3014-3024`, `signExts .node/.dll` `:3010`.
- Publish: GitHub per update channel, or a generic mock feed `:2851-2865`. AppImage is named without a version so it can update in place `:2970-2976`.
- Rust is already in the build: `native/resource-monitor` and `native/{hyprland,kde}-snap-shot` are built with cargo by this script (`:2317-2425`). `native/` had 20 commits in 90 days.
- Tauri 2: **medium**. The Tauri bundler covers dmg/app, AppImage/deb, nsis/msi. You must recreate plist keys, entitlements, protocol registration, sidecars (Node + server tree + helpers), signing and the updater manifest. Expect permanent conflict pressure: upstream edits this file ~60 times per 90 days.

---

## 5. Risks for the fork

1. The preview/browser subsystem (52 bridge methods, Manager.ts churn 75, CDP relay to the server's Playwright) has **no macOS/Linux equivalent** in system webviews and is feasible on Windows only through WebView2 CDP glue. Biggest single risk.
2. `<webview>` lives in apps/web (`HostedBrowserWebview.tsx`, `PreviewView.tsx`, churn 24/46). Replacing it means patching upstream's highest-churn app.
3. Sync IPC (9 sites) needs an init-script snapshot layer.
4. The server launch contract (Electron-as-Node, asar, fds 3-7) is owned upstream. Changing it touches `apps/server/src/cli/config.ts`.
5. Data migration: new origin (localStorage), safeStorage blobs, electron-store Clerk tokens, and existing electron-updater installs (users must move to a new feed).
6. Churn: apps/desktop ~556 commits / 90 days. Every Electron-side change upstream needs a mirrored Rust change unless the logic stays in a Node sidecar.

---

## Appendix A: all 143 desktopBridge methods (generated)

Generated by `python -I scratchpad/scripts/bridge_table.py t3code <out>`. Transport: invoke = `ipcRenderer.invoke`; on (push) = main→renderer `webContents.send`; sendSync = synchronous; local = no IPC. Not listed: `previewPictureInPicture.onFrame` (push, `PREVIEW_PICTURE_IN_PICTURE_FRAME_CHANNEL`, `preview-pip-preload.ts:7`).

| # | Method | Transport | Channel constant / impl | preload.ts line |
|---|---|---|---|---|
| 1 | `getAppBranding` | sendSync | `GET_APP_BRANDING_CHANNEL` | 107 |
| 2 | `getRelayTelemetryEnabled` | sendSync | `GET_RELAY_TELEMETRY_ENABLED_CHANNEL` | 114 |
| 3 | `getPathForFile` | local (no IPC) | `webUtils.getPathForFile(file),` | 118 |
| 4 | `getClientPlatform` | local (no IPC) | `clientPlatform,` | 119 |
| 5 | `restartAudioService` | invoke | `RESTART_AUDIO_SERVICE_CHANNEL` | 120 |
| 6 | `setNotificationBadge` | invoke | `SET_NOTIFICATION_BADGE_CHANNEL` | 121 |
| 7 | `onNotificationBadgeClear` | on (push) | `SET_NOTIFICATION_BADGE_CHANNEL` | 123 |
| 8 | `onTrackpadScrollBegin` | on (push) | `TRACKPAD_SCROLL_BEGIN_CHANNEL` | 128 |
| 9 | `onTrackpadScrollEnd` | on (push) | `TRACKPAD_SCROLL_END_CHANNEL` | 133 |
| 10 | `revealWindow` | invoke | `REVEAL_WINDOW_CHANNEL` | 138 |
| 11 | `getPrimaryPasteEnabled` | local (no IPC) | `primaryPasteEnabled,` | 139 |
| 12 | `getSystemLocale` | sendSync | `GET_SYSTEM_LOCALE_CHANNEL` | 140 |
| 13 | `getPreferredSystemLanguages` | sendSync | `GET_PREFERRED_SYSTEM_LANGUAGES_CHANNEL` | 144 |
| 14 | `getLocalEnvironmentBootstraps` | sendSync | `GET_LOCAL_ENVIRONMENT_BOOTSTRAPS_CHANNEL` | 150 |
| 15 | `getLocalEnvironmentBearerToken` | invoke | `GET_LOCAL_ENVIRONMENT_BEARER_TOKEN_CHANNEL` | 157 |
| 16 | `getLocalEnvironmentEnabled` | sendSync | `GET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL` | 159 |
| 17 | `setLocalEnvironmentEnabled` | invoke | `SET_LOCAL_ENVIRONMENT_ENABLED_CHANNEL` | 161 |
| 18 | `getHostEnvironmentId` | invoke | `GET_HOST_ENVIRONMENT_ID_CHANNEL` | 163 |
| 19 | `getClientSettings` | invoke | `GET_CLIENT_SETTINGS_CHANNEL` | 164 |
| 20 | `setClientSettings` | invoke | `SET_CLIENT_SETTINGS_CHANNEL` | 165 |
| 21 | `requestSnapShotPermissions` | invoke | `REQUEST_SNAP_SHOT_PERMISSIONS_CHANNEL` | 167 |
| 22 | `getSnapShotState` | invoke | `GET_SNAP_SHOT_STATE_CHANNEL` | 169 |
| 23 | `setupSnapShot` | invoke | `SETUP_SNAP_SHOT_CHANNEL` | 170 |
| 24 | `previewSnapShotConfig` | invoke | `PREVIEW_SNAP_SHOT_CONFIG_CHANNEL` | 171 |
| 25 | `applySnapShotConfig` | invoke | `APPLY_SNAP_SHOT_CONFIG_CHANNEL` | 173 |
| 26 | `checkSnapShotShortcut` | invoke | `CHECK_SNAP_SHOT_SHORTCUT_CHANNEL` | 174 |
| 27 | `setSnapShotShortcutSuppressed` | invoke | `SET_SNAP_SHOT_SHORTCUT_SUPPRESSED_CHANNEL` | 176 |
| 28 | `listPendingSnapShots` | invoke | `LIST_PENDING_SNAP_SHOTS_CHANNEL` | 178 |
| 29 | `readSnapShot` | invoke | `READ_SNAP_SHOT_CHANNEL` | 179 |
| 30 | `setSnapShotAnimationDestination` | invoke | `SET_SNAP_SHOT_ANIMATION_DESTINATION_CHANNEL` | 180 |
| 31 | `dismissSnapShotAnimation` | invoke | `DISMISS_SNAP_SHOT_ANIMATION_CHANNEL` | 182 |
| 32 | `acknowledgeSnapShot` | invoke | `ACKNOWLEDGE_SNAP_SHOT_CHANNEL` | 184 |
| 33 | `getConnectionCatalog` | invoke | `GET_CONNECTION_CATALOG_CHANNEL` | 185 |
| 34 | `setConnectionCatalog` | invoke | `SET_CONNECTION_CATALOG_CHANNEL` | 186 |
| 35 | `discoverSshHosts` | invoke | `DISCOVER_SSH_HOSTS_CHANNEL` | 188 |
| 36 | `resolveSshHost` | invoke | `RESOLVE_SSH_HOST_CHANNEL` | 189 |
| 37 | `ensureSshEnvironment` | invoke | `ENSURE_SSH_ENVIRONMENT_CHANNEL` | 190 |
| 38 | `disconnectSshEnvironment` | invoke | `DISCONNECT_SSH_ENVIRONMENT_CHANNEL` | 197 |
| 39 | `fetchSshEnvironmentDescriptor` | invoke | `FETCH_SSH_ENVIRONMENT_DESCRIPTOR_CHANNEL` | 199 |
| 40 | `bootstrapSshBearerSession` | invoke | `BOOTSTRAP_SSH_BEARER_SESSION_CHANNEL` | 201 |
| 41 | `fetchSshSessionState` | invoke | `FETCH_SSH_SESSION_STATE_CHANNEL` | 206 |
| 42 | `onSshPasswordPrompt` | on (push) | `SSH_PASSWORD_PROMPT_CHANNEL` | 208 |
| 43 | `onSshPasswordPromptSettled` | on (push) | `SSH_PASSWORD_PROMPT_SETTLED_CHANNEL` | 219 |
| 44 | `resolveSshPasswordPrompt` | invoke | `RESOLVE_SSH_PASSWORD_PROMPT_CHANNEL` | 230 |
| 45 | `getServerExposureState` | invoke | `GET_SERVER_EXPOSURE_STATE_CHANNEL` | 232 |
| 46 | `setServerExposureMode` | invoke | `SET_SERVER_EXPOSURE_MODE_CHANNEL` | 233 |
| 47 | `setTailscaleServeEnabled` | invoke | `SET_TAILSCALE_SERVE_ENABLED_CHANNEL` | 235 |
| 48 | `getAdvertisedEndpoints` | invoke | `GET_ADVERTISED_ENDPOINTS_CHANNEL` | 237 |
| 49 | `getWslState` | invoke | `GET_WSL_STATE_CHANNEL` | 238 |
| 50 | `setWslBackendEnabled` | invoke | `SET_WSL_BACKEND_ENABLED_CHANNEL` | 239 |
| 51 | `setWslDistro` | invoke | `SET_WSL_DISTRO_CHANNEL` | 241 |
| 52 | `setWslOnly` | invoke | `SET_WSL_ONLY_CHANNEL` | 242 |
| 53 | `pickFolder` | invoke | `PICK_FOLDER_CHANNEL` | 243 |
| 54 | `toLocalBackendPath` | invoke | `TO_LOCAL_BACKEND_PATH_CHANNEL` | 244 |
| 55 | `pickProjectFavicon` | invoke | `PICK_PROJECT_FAVICON_CHANNEL` | 246 |
| 56 | `pickThemeFiles` | invoke | `PICK_THEME_FILES_CHANNEL` | 248 |
| 57 | `setTheme` | invoke | `SET_THEME_CHANNEL` | 249 |
| 58 | `showContextMenu` | invoke | `CONTEXT_MENU_CHANNEL` | 250 |
| 59 | `receiveProviderAuthCallback` | invoke | `RECEIVE_PROVIDER_AUTH_CALLBACK_CHANNEL` | 256 |
| 60 | `cancelProviderAuthCallback` | invoke | `CANCEL_PROVIDER_AUTH_CALLBACK_CHANNEL` | 258 |
| 61 | `startFileDrag` | invoke | `START_FILE_DRAG_CHANNEL` | 260 |
| 62 | `openExternal` | invoke | `OPEN_EXTERNAL_CHANNEL` | 261 |
| 63 | `readMedia` | invoke | `READ_MEDIA_CHANNEL` | 262 |
| 64 | `checkSystemPermission` | invoke | `CHECK_SYSTEM_PERMISSION_CHANNEL` | 263 |
| 65 | `appleSpeech.supportedLocales` | invoke | `APPLE_SPEECH_AVAILABLE_CHANNEL` | 266 |
| 66 | `appleSpeech.prepare` | invoke | `APPLE_SPEECH_PREPARE_CHANNEL` | 268 |
| 67 | `appleSpeech.transcribe` | invoke | `APPLE_SPEECH_TRANSCRIBE_CHANNEL` | 270 |
| 68 | `openSystemSettings` | invoke | `OPEN_SYSTEM_SETTINGS_CHANNEL` | 273 |
| 69 | `probeRemoteEditors` | invoke | `PROBE_REMOTE_EDITORS_CHANNEL` | 275 |
| 70 | `pasteAsText` | invoke | `PASTE_AS_TEXT_CHANNEL` | 276 |
| 71 | `onMenuAction` | on (push) | `MENU_ACTION_CHANNEL` | 277 |
| 72 | `onSnapShotEvent` | on (push) | `SNAP_SHOT_EVENT_CHANNEL` | 288 |
| 73 | `onQuitShortcut` | on (push) | `QUIT_SHORTCUT_CHANNEL` | 299 |
| 74 | `getWindowFullscreenState` | sendSync | `GET_WINDOW_FULLSCREEN_STATE_CHANNEL` | 320 |
| 75 | `getWindowZoomFactor` | local (no IPC) | `webFrame.getZoomFactor(),` | 322 |
| 76 | `onWindowFullscreenStateChange` | on (push) | `WINDOW_FULLSCREEN_STATE_CHANNEL` | 323 |
| 77 | `getUpdateState` | invoke | `UPDATE_GET_STATE_CHANNEL` | 334 |
| 78 | `setUpdateChannel` | invoke | `UPDATE_SET_CHANNEL_CHANNEL` | 335 |
| 79 | `checkForUpdate` | invoke | `UPDATE_CHECK_CHANNEL` | 337 |
| 80 | `downloadUpdate` | invoke | `UPDATE_DOWNLOAD_CHANNEL` | 338 |
| 81 | `installUpdate` | invoke | `UPDATE_INSTALL_CHANNEL` | 339 |
| 82 | `cliCommand.getState` | invoke | `CLI_COMMAND_GET_STATE_CHANNEL` | 342 |
| 83 | `cliCommand.install` | invoke | `CLI_COMMAND_INSTALL_CHANNEL` | 343 |
| 84 | `cliCommand.uninstall` | invoke | `CLI_COMMAND_UNINSTALL_CHANNEL` | 344 |
| 85 | `cliCommand.addToPath` | invoke | `CLI_COMMAND_ADD_TO_PATH_CHANNEL` | 345 |
| 86 | `onUpdateState` | on (push) | `UPDATE_STATE_CHANNEL` | 347 |
| 87 | `webLinks.setReady` | invoke | `WEB_LINK_READY_CHANNEL` | 359 |
| 88 | `webLinks.onOpen` | on (push) | `WEB_LINK_OPEN_CHANNEL` | 360 |
| 89 | `appActivation.setReady` | invoke | `DESKTOP_APP_ACTIVATION_READY_CHANNEL` | 371 |
| 90 | `appActivation.complete` | invoke | `DESKTOP_APP_ACTIVATION_COMPLETE_CHANNEL` | 373 |
| 91 | `appActivation.onRequest` | on (push) | `DESKTOP_APP_ACTIVATION_REQUEST_CHANNEL` | 375 |
| 92 | `preview.setForwardedShortcuts` | invoke | `PREVIEW_SET_FORWARDED_SHORTCUTS_CHANNEL` | 390 |
| 93 | `preview.createTab` | invoke | `PREVIEW_CREATE_TAB_CHANNEL` | 392 |
| 94 | `preview.closeTab` | invoke | `PREVIEW_CLOSE_TAB_CHANNEL` | 399 |
| 95 | `preview.registerWebview` | invoke | `PREVIEW_REGISTER_WEBVIEW_CHANNEL` | 400 |
| 96 | `preview.navigate` | invoke | `PREVIEW_NAVIGATE_CHANNEL` | 402 |
| 97 | `preview.goBack` | invoke | `PREVIEW_GO_BACK_CHANNEL` | 404 |
| 98 | `preview.goForward` | invoke | `PREVIEW_GO_FORWARD_CHANNEL` | 405 |
| 99 | `preview.refresh` | invoke | `PREVIEW_REFRESH_CHANNEL` | 406 |
| 100 | `preview.stopLoading` | invoke | `PREVIEW_STOP_LOADING_CHANNEL` | 407 |
| 101 | `preview.zoomIn` | invoke | `PREVIEW_ZOOM_IN_CHANNEL` | 408 |
| 102 | `preview.zoomOut` | invoke | `PREVIEW_ZOOM_OUT_CHANNEL` | 409 |
| 103 | `preview.resetZoom` | invoke | `PREVIEW_RESET_ZOOM_CHANNEL` | 410 |
| 104 | `preview.setZoomFactor` | invoke | `PREVIEW_SET_ZOOM_FACTOR_CHANNEL` | 411 |
| 105 | `preview.hardReload` | invoke | `PREVIEW_HARD_RELOAD_CHANNEL` | 413 |
| 106 | `preview.setColorScheme` | invoke | `PREVIEW_SET_COLOR_SCHEME_CHANNEL` | 414 |
| 107 | `preview.setAudioMuted` | invoke | `PREVIEW_SET_AUDIO_MUTED_CHANNEL` | 416 |
| 108 | `preview.findInPage` | invoke | `PREVIEW_FIND_IN_PAGE_CHANNEL` | 418 |
| 109 | `preview.stopFindInPage` | invoke | `PREVIEW_STOP_FIND_IN_PAGE_CHANNEL` | 425 |
| 110 | `preview.setShown` | invoke | `PREVIEW_SET_SHOWN_CHANNEL` | 427 |
| 111 | `preview.setCaptureDrawn` | invoke | `PREVIEW_SET_CAPTURE_DRAWN_CHANNEL` | 429 |
| 112 | `preview.openDevTools` | invoke | `PREVIEW_OPEN_DEVTOOLS_CHANNEL` | 431 |
| 113 | `preview.listBrowserImportSources` | invoke | `PREVIEW_IMPORT_SOURCES_CHANNEL` | 433 |
| 114 | `preview.importBrowserCookies` | invoke | `PREVIEW_IMPORT_COOKIES_CHANNEL` | 434 |
| 115 | `preview.clearCookies` | invoke | `PREVIEW_CLEAR_COOKIES_CHANNEL` | 436 |
| 116 | `preview.clearCache` | invoke | `PREVIEW_CLEAR_CACHE_CHANNEL` | 438 |
| 117 | `preview.getPreviewConfig` | invoke | `PREVIEW_GET_CONFIG_CHANNEL` | 440 |
| 118 | `preview.onTunnelAccessRequest` | on (push) | `PREVIEW_TUNNEL_ACCESS_REQUEST_CHANNEL` | 446 |
| 119 | `preview.resolveTunnelAccess` | invoke | `PREVIEW_TUNNEL_ACCESS_RESOLVE_CHANNEL` | 458 |
| 120 | `preview.forwardPort` | invoke | `PORT_FORWARD_START_CHANNEL` | 460 |
| 121 | `preview.stopPortForward` | invoke | `PORT_FORWARD_STOP_CHANNEL` | 462 |
| 122 | `preview.listPortForwards` | invoke | `PORT_FORWARD_LIST_CHANNEL` | 464 |
| 123 | `preview.sharesLoopback` | invoke | `PORT_FORWARD_SHARES_LOOPBACK_CHANNEL` | 465 |
| 124 | `preview.onPortForwards` | on (push) | `PORT_FORWARD_CHANGE_CHANNEL` | 467 |
| 125 | `preview.setAnnotationTheme` | invoke | `PREVIEW_SET_ANNOTATION_THEME_CHANNEL` | 476 |
| 126 | `preview.setAnnotationSendEnabled` | invoke | `PREVIEW_SET_ANNOTATION_SEND_ENABLED_CHANNEL` | 478 |
| 127 | `preview.annotationVoice.onEvent` | on (push) | `PREVIEW_ANNOTATION_VOICE_EVENT_CHANNEL` | 484 |
| 128 | `preview.annotationVoice.update` | invoke | `PREVIEW_ANNOTATION_VOICE_STATE_CHANNEL` | 492 |
| 129 | `preview.pickElement` | invoke | `PREVIEW_PICK_ELEMENT_CHANNEL` | 495 |
| 130 | `preview.cancelPickElement` | invoke | `PREVIEW_CANCEL_PICK_ELEMENT_CHANNEL` | 497 |
| 131 | `preview.captureScreenshot` | invoke | `PREVIEW_CAPTURE_SCREENSHOT_CHANNEL` | 499 |
| 132 | `preview.revealArtifact` | invoke | `PREVIEW_REVEAL_ARTIFACT_CHANNEL` | 501 |
| 133 | `preview.copyArtifactToClipboard` | invoke | `PREVIEW_COPY_ARTIFACT_CHANNEL` | 503 |
| 134 | `preview.pictureInPicture.open` | invoke | `PREVIEW_PICTURE_IN_PICTURE_OPEN_CHANNEL` | 506 |
| 135 | `preview.pictureInPicture.close` | invoke | `PREVIEW_PICTURE_IN_PICTURE_CLOSE_CHANNEL` | 508 |
| 136 | `preview.recording.onInput` | on (push) | `PREVIEW_RECORDING_INPUT_CHANNEL` | 512 |
| 137 | `preview.recording.startScreencast` | invoke | `PREVIEW_RECORDING_START_CHANNEL` | 521 |
| 138 | `preview.recording.stopScreencast` | invoke | `PREVIEW_RECORDING_STOP_CHANNEL` | 523 |
| 139 | `preview.recording.save` | invoke | `PREVIEW_RECORDING_SAVE_CHANNEL` | 525 |
| 140 | `preview.onStateChange` | on (push) | `PREVIEW_STATE_CHANGE_CHANNEL` | 532 |
| 141 | `preview.onPointerEvent` | on (push) | `PREVIEW_POINTER_EVENT_CHANNEL` | 545 |
| 142 | `preview.onOpenLink` | on (push) | `PREVIEW_OPEN_LINK_CHANNEL` | 554 |
| 143 | `preview.onFindResult` | on (push) | `PREVIEW_FIND_RESULT_CHANNEL` | 563 |
