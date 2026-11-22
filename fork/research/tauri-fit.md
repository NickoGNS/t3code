# Tauri 2 as a replacement for T3 Code's Electron shell

Date: 2026-11-22. Tauri stable is `tauri v2.12.7` (released 2026-11-18, from `gh release list --repo tauri-apps/tauri`).
Clone path below means the upstream clone at `scratchpad/t3code`. Downloaded source pages are in `scratchpad/web/` (raw HTML plus `.txt` versions).

## Bottom line

1. **On Windows, the memory case is not proven. One published measurement says it is worse.** Elanis' benchmark (empty app, Nov 2026, Electron 45.1 vs Tauri 2.12) reports main+children median memory of **Tauri ≈315 MB vs Electron ≈279 MB on Windows x64**. WebView2 runs its own browser, renderer and GPU processes, the same model as Electron's Chromium. Large wins are reported only on macOS and Linux, and both numbers have counting caveats (see Memory below).
2. **The built-in browser preview has no Tauri equivalent on macOS and Linux.** T3 Code's preview drives the guest page through the Chrome DevTools Protocol: screencast, input dispatch, Runtime.evaluate, media emulation, and a raw CDP relay. WebView2 exposes CDP, so Windows can be covered by a custom Rust plugin. WKWebView and WebKitGTK have no CDP. The only parity path is Tauri's v3 CEF runtime, which is alpha and bundles Chromium again. That gives back the memory savings.
3. **Tauri doesn't touch the Node server's memory.** The server already runs as a separate Node process today (Electron binary with `ELECTRON_RUN_AS_NODE=1`). Under Tauri it is still a Node process, as a sidecar. Only the shell's share of memory changes.
4. **Merging upstream gets worse.** A Tauri shell is a rewrite of about 48k LOC in `apps/desktop`. None of the ~557 upstream desktop commits per 90 days would merge into it; each one becomes a manual re-port. The rust-anything enable/disable loop works for swapping one unit at a time. It doesn't apply to replacing the shell.

## What T3 Code's desktop shell uses today (evidence from the clone)

- Dependencies (`apps/desktop/package.json`): `electron 44.10.1`, `electron-updater 6.8.9`, `electron-builder 26.16.1`, `electron-store`, `@clerk/electron`, `@clerk/electron-passkeys`, `electron-webauthn`, `@napi-rs/keyring`, `ffi-rs`, `@crowecawcaw/xa11y`, `dbus-next`, `playwright-core`.
- Size: `apps/desktop/src` has 47,794 lines of non-test `.ts` (`wc -l`). The largest file is `preview/Manager.ts` at 4,201 lines.
- Electron API usage counts, non-test `.ts`, from `grep -rhoE ... | sort | uniq -c`:
  - powerMonitor 24
  - openExternal 23
  - titleBarOverlay 15
  - showMessageBox 15
  - ipcMain 15
  - safeStorage 14
  - clipboard 14
  - Notification 12
  - `.debugger.` 9
  - setWindowOpenHandler 5
  - setAsDefaultProtocolClient 5
  - nativeTheme 5
  - webviewTag 4
  - showOpenDialog 4
  - globalShortcut 4
  - contextBridge 4
  - webRequest 3
  - desktopCapturer 2
  - `<webview` 2
  - setPermissionRequestHandler 1
  - registerSchemesAsPrivileged 1
  - protocol.handle 1
  - fromPartition 1
  - **Tray: 0**
- Preview uses the `<webview>` tag: `window/DesktopWindow.ts:496` sets `webviewTag: true`, and `apps/web/src/browser/HostedBrowserWebview.tsx:398` renders `<webview`. 13 files in `apps/web/src` mention webview.
- Preview uses CDP through `webContents.debugger`:
  - `preview/Manager.ts:2136`: Runtime.evaluate
  - `preview/Manager.ts:2553`: Emulation.setEmulatedMedia
  - `preview/Manager.ts:2821`: generic `sendCommand(method, params)`
  - `preview/DesktopBrowserHost.ts:327,562`: Page.startScreencast/stopScreencast and debugger messages
  - `preview/CdpRelay.ts`, 330 lines: raw CDP relay
  - Tests show Input.dispatchMouseEvent and Input.dispatchKeyEvent (`DesktopBrowserHost.test.ts:426,527`).
- Preview sessions:
  - `session.fromPartition` (`preview/BrowserSession.ts:608`)
  - `setPermissionRequestHandler` (`:655`)
  - `webRequest.onBeforeSendHeaders` (`:683`)
  - `webRequest.onBeforeRequest` (`preview/LoopbackTunnel.ts:604`)
  - Chromium cookie and key import (`preview/BrowserImport/*`)
- Passkeys:
  - Native backend on macOS only: `preview/Passkeys.ts:114-116`, comment "Chromium already delegates to Windows Hello."
  - `backendFor = platform === "darwin" ? macPasskeyBackend : undefined`, backed by `electron-webauthn` (`preview/PasskeyBackendMac.ts:15`).
  - The upstream release uses the Apple entitlement `com.apple.developer.web-browser.public-key-credential` (`docs/operations/release.md:663-667`).
- Clerk: `@clerk/electron` (`app/DesktopClerk.ts:1`, `preload.ts:11`).
- The server process is spawned with `executablePath: process.execPath` and `ELECTRON_RUN_AS_NODE: "1"` (`backend/DesktopBackendConfiguration.ts:562,574`).
- Server native addons (`apps/server/package.json`): `node-pty`, `@napi-rs/keyring`, `ffi-rs`, `@ff-labs/fff-node`, `transcribe-cpp`. Root `package.json:76` pins node `26.13.1`.
- Screenshots and accessibility use `desktopCapturer` (`snapShot/DesktopSnapShot.ts:374,533`) and the `xa11y` native addon (`snapShot/RegionSnapShotWorker.ts:7`).
- Global shortcuts use `globalShortcut` (`snapShot/DesktopSnapShot.ts:745,1344`). Wayland has its own portal path (`snapShot/PortalCaptureShortcut.ts`).
- Renderer bridge: `contextBridge.exposeInMainWorld("desktopBridge", ...)` (`preload.ts:106`). 101 files in `apps/web/src` reference `desktopBridge`.

## Feature-by-feature

### Multi-webview (the preview's `<webview>` / WebContentsView)

- **API.**
  - `Window::add_child(webview_builder, position, size)` is "Available on desktop and crate feature unstable only". Its docs say: "This is the multiwebview API ... It requires the unstable Cargo feature and is only available on desktop."
  - It is not resized with the window unless `auto_resize` is set.
  - `WebviewBuilder` itself is "Available on crate feature unstable only."
  - Sources: docs.rs tauri 2.12.7, `window/struct.Window.html` and `webview/struct.WebviewBuilder.html` (saved `web/window.txt:219-240`, `web/webviewbuilder.txt:184`). The feature is defined in `crates/tauri/Cargo.toml` as `unstable = ["tauri-runtime-wry?/unstable"]`.
- **Status.** It shipped in Tauri 2.0 "behind the unstable feature flag" (v2.tauri.app/blog/tauri-20, saved `web/tauri20blog.txt:192`). It is still unstable in 2.12.7.
- **Open multiwebview bugs** (`gh search issues multiwebview --repo tauri-apps/tauri`):
  - #10420 Broken positioning (open; a Linux GTK root cause was posted 2026-06-02)
  - #11376 only the last child renders (open; patch in PR #11616)
  - #8705 double character input on macOS
  - #10194 arrow keys print invalid characters under `unstable` on macOS (open, updated 2026-07-02)
  - #9611 can't fix position and use auto_resize together
  - Closed: #16132 child webviews ignore set_bounds on Linux (closed 2026-09-24)
- **Semantics.**
  - Child webviews are native views placed by coordinates. They are not DOM elements.
  - A 2026-10-19 comment on tauri#2709 says "the native view always renders above the page content". That comment is about the CEF runtime, but the same holds for any native child view.
  - Consequence: no web-UI overlay can sit on top of the preview (popovers, annotation canvas, element-pick overlay). Bounds must be synced from React to Rust, which means fork edits in `apps/web`, the highest-churn area upstream.
  - Electron's `<webview>` lives in the DOM, so T3 Code gets layout and focus for free today. See the `PreviewView.tsx:866` comment about focusing the `<webview>` element.
- **Per-partition storage.**
  - `data_directory(PathBuf)` (Windows and Linux).
  - `data_store_identifier([u8;16])`: "macOS / iOS: Available on macOS >= 14 ... Windows / Linux / Android: Unsupported."
  - `incognito` (WebView2 101.0.1210.39+; non-persistent store on macOS).
  - Source: `web/webviewbuilder.txt:531-591`.
  - Cost on Windows: each user data folder gets its own WebView2 process collection. "If an application makes use of multiple user data folders, a collection of WebView2 Runtime processes will be created for each of these user data folders" (learn.microsoft.com/.../webview2/concepts/process-model, saved `web/wv2proc.txt:40`). Mirroring Electron's per-preview partitions multiplies browser and GPU processes.
- **Request interception (LoopbackTunnel, header rewrite).**
  - `on_web_resource_request` is "Currently only implemented for the tauri URI protocol ... not executed when using external URLs" (`web/webviewbuilder.txt:240-250`). It is not a `webRequest` equivalent.
  - `proxy_url` (http or socks5) works on all platforms, but "macOS: Requires the macos-proxy feature flag and only compiles for macOS 14+" (`:551-555`). It is a plausible replacement for LoopbackTunnel.
  - Windows can also reach WebView2's native APIs through `Webview::with_webview`. GUESS: the WebView2 `WebResourceRequested` event works there, but it is not verified in Tauri.
- **Cookies.** `Webview::set_cookie`, `delete_cookie`, `cookies_for_url` and `cookies` exist (`web/webview.txt:561-590`). That is enough for the Chromium cookie import.
- **Native escape hatch.** `with_webview(FnOnce(PlatformWebview))` gives the platform handle. The docs warn that "webview2-com, webkit2gtk, objc2_web_kit ... may be updated in minor releases of Tauri. Therefore it's recommended to pin Tauri to at least a minor version" (`web/webview.txt:345-352`).

### CDP / page automation (decisive for the preview)

- **WebView2.** "Use the Chrome DevTools Protocol for features that aren't implemented in the WebView2 platform ... Win32 C/C++: CallDevToolsProtocolMethod, ICoreWebView2DevToolsProtocolEventReceiver" (learn.microsoft.com/.../webview2/how-to/chromium-devtools-protocol, saved `web/wv2cdp.txt:28-32`). Reachable from Rust through `with_webview` → controller → CoreWebView2. This is a custom plugin of moderate size.
- **WKWebView.**
  - `isInspectable` only allows "Safari Web Inspector access" (developer.apple.com/documentation/webkit/wkwebview/isinspectable, macOS 13.3+). There is no CDP.
  - `takeSnapshot(with:completionHandler:)` (macOS 10.13+) can stand in for screencast frames. Input dispatch, media emulation and arbitrary CDP have no WKWebView API. GUESS, based on reading only these API pages: they would need JS injection, which is not equivalent (no trusted events).
- **WebKitGTK.** `webkit_web_view_get_snapshot` exists (webkitgtk.org/reference/webkitgtk/stable/method.WebView.get_snapshot.html). Devtools are the Web Inspector (`enable-developer-extras`). There is no CDP.
- **Only parity path.**
  - Tauri's CEF runtime: `crates/tauri-runtime-cef` exists on the `v3` and `feat/cef` branches but not on `dev`. `crates/tauri/Cargo.toml` on `v3` reads `version = "3.0.0-alpha.6"`.
  - Open CEF bugs: #16189 "Linux: idle main thread spins at 100% CPU", #16251 keyboard input fails, #16249, #15748.
  - It brings Chromium back, which cancels the memory and size argument.

### WebAuthn / passkeys

- **Windows (WebView2): mixed.**
  - Open MicrosoftEdge/WebView2Feedback#5663 (updated 2026-08-04): "WebAuthn / Passkey (Windows Hello) not working in WebView2 while working in Edge and Chrome", with `isUserVerifyingPlatformAuthenticatorAvailable()` returning false. The reporter mentions local machines and VDI.
  - tauri#7926 comment (2025-10-04): "On Windows 11 passkeys work fine". tauri#6471 comment (2025-11-13): "Windows side seems to be working fine".
  - Verdict: likely works on stock Windows 11 but is not guaranteed. Today T3 Code relies on Chromium's Windows Hello path (`Passkeys.ts:114`).
- **macOS (WKWebView): needs an entitlement, which T3 Code already uses.**
  - WebKit bug 250912: "In WKWebView, we only allow passkeys to be used if it's in an entitled web browser or has matching associated domain" (bugs.webkit.org/show_bug.cgi?id=250912, RESOLVED FIXED, 259253@main).
  - Apple's `com.apple.developer.web-browser.public-key-credential` page (macOS 13.3+): "lets your app make registration and assertion requests for passkeys and security keys for any relying party identifier. Only add this entitlement if your app can act as a user's web browser." It is a managed capability; Apple reviews each request.
  - Upstream already requests it (`docs/operations/release.md:663-667`). So under Tauri, macOS preview passkeys might work natively in WKWebView without the `electron-webauthn` bridge. GUESS, not tested.
  - tauri#6471 (open, `NotAllowedError` on macOS). GUESS: this is the no-entitlement case.
  - **A private fork must request the entitlement under its own Apple team.** This applies to Electron and Tauri alike.
- **Linux (WebKitGTK).** No first-party evidence of WebAuthn support was found. The community plugin `tauri-plugin-webauthn` (Profiidev) claims Windows, Linux and Android support, according to a tauri#7926 comment. It is not first-party.
- **Clerk.** Clerk lists Electron as an official SDK. Tauri appears only as "community-maintained plugin" `Nipsuli/tauri-plugin-clerk` (clerk.com/docs/reference/overview.md, lines 13 and 40). `@clerk/electron` and `@clerk/electron-passkeys` would need a custom bridge or that community plugin.

### Sidecar: running the Node server

- `bundle.externalBin` takes binaries named with a target-triple suffix, e.g. `my-sidecar-x86_64-unknown-linux-gnu` (v2.tauri.app/develop/sidecar, saved `web/sidecar.txt:10-27`). It needs `shell:allow-execute` or `allow-spawn` permissions (`:91-108`).
- The official Node guide uses `@yao-pkg/pkg` and notes: "You can also embed the Node runtime itself into your Tauri application and ship bundled JavaScript as a resource, but this will ship the JavaScript content as readable-ish files and the runtime is usually larger" (v2.tauri.app/learn/sidecar-nodejs, `web/sidecarnode.txt:16-17`).
- Node SEA is "Stability: 1.1 - Active development". "Native addons (.node files) cannot be loaded directly from the VFS because process.dlopen() requires files on the real file system ... write the asset to a temporary file first" (nodejs.org/api/single-executable-applications.html).
  - The server needs node-pty, ffi-rs, transcribe-cpp, fff-node and keyring. Every one would be extracted at startup.
  - Simplest route: ship a plain `node` binary as the sidecar and the server bundle plus native modules as resources. That gives back much of Tauri's install-size advantage.
- Lifecycle: `CommandChild::kill`, and `Drop` "Kills the child process (or its process group / job object) if kill_on_drop is enabled" (docs.rs tauri-plugin-shell `CommandChild`). T3 Code's `DesktopBackendManager.ts` (1,223 lines) does its own spawn and supervision through Effect. It could keep using Rust `std::process`/tokio directly.

### Updater

- `tauri-plugin-updater` runs on Windows, Linux and macOS. "Tauri's updater needs a signature ... This cannot be disabled." It uses its own static-JSON or server endpoint format with minisign-style `pubkey`. Artifacts are `.app.tar.gz` on macOS, `.AppImage` on Linux, and NSIS `-setup.exe` or `.msi` on Windows (v2.tauri.app/plugin/updater, `web/updater.txt:63-156`).
- No differential or delta updates appear on that page.
- Existing Electron users (electron-updater feed) would need a one-time bridge release. GUESS.
- Upstream's `DesktopUpdates.ts` (1,469 lines) and `DesktopRemoteUpdates.ts` (542 lines) would be rewritten.

### Deep links

- `tauri-plugin-deep-link`: Windows, Linux and macOS. On macOS (and mobile): "Deep links must be registered in config. Dynamic registration at runtime is not supported." Windows and Linux can call `register()` at runtime (`web/deeplink.txt:17-21,232-252`).
- It integrates with `tauri-plugin-single-instance` (feature `deep-link`) so the running instance receives URLs (`:121-145`). This covers `setAsDefaultProtocolClient` and `DesktopLinuxUrlHandler.ts`.

### Tray

- Core feature `tray-icon` with `TrayIconBuilder` and menu events (v2.tauri.app/learn/system-tray). **T3 Code uses no Tray today (0 hits).** Not needed.

### Global shortcuts

- `tauri-plugin-global-shortcut` lists Windows, Linux and macOS. It is built on `global-hotkey`, whose README says "Linux (X11 Only)" (raw README, tauri-apps/global-hotkey).
- On Wayland you still need the XDG portal path. T3 Code already has one (`PortalCaptureShortcut.ts`, 462 lines) that it would port.

### Notifications

- `tauri-plugin-notification` runs on Windows, Linux and macOS. On Windows it "Only works for installed apps. Shows powershell name & icon in development."
- The docs page still says the Actions API is "Mobile Only" (`web/notification.txt:14-15,105-107`).
- The plugin CHANGELOG for 2.6.0 says the opposite: "Report actions on desktop: a click on a notification (`tap`) ... reaches `onAction`" (plugins-workspace PR #3671). The current version is 2.8.1, using `notify-rust 4.18`. The docs page is stale; click handling exists on desktop.

### Secure storage / keyring (`safeStorage`, 14 uses)

- No official keyring plugin. The official plugin list (v2.tauri.app/plugin) has Stronghold, Store, and others.
- Stronghold is an encrypted vault that needs a 32-byte password hash ("The password hash must contain exactly 32 bytes", `web/stronghold.txt:62-84`). It is not an OS-keychain-backed `safeStorage` replacement.
- Use the `keyring` crate directly, through a small custom command. Its features are `apple-native-keyring-store`, `windows-native-keyring-store` and `linux-keyutils-keyring-store` (docs.rs/keyring). T3 Code already uses `@napi-rs/keyring` for Chromium keys.

### Window state

- `tauri-plugin-window-state`: all desktop platforms. It saves and restores windows automatically, with `saveWindowState(StateFlags)` (v2.tauri.app/plugin/window-state). Covered.

### Title bar (titleBarOverlay, 15 uses; trafficLightPosition)

- Docs cover `decorations: false` plus `data-tauri-drag-region`, and macOS `TitleBarStyle::Transparent` (v2.tauri.app/learn/window-customization, `web/windowcustom.txt:25-214`).
- No Windows equivalent of Electron's `titleBarOverlay` (native caption buttons over web content) appears in those docs.
- GUESS: custom-drawn caption buttons lose Windows 11 Snap Layouts on hover. Not verified.

### IPC performance

- Commands are JSON-RPC-like ("all arguments and return data must be serializable to JSON", v2.tauri.app/concept/inter-process-communication).
- Tauri 2 added raw payloads and channels: "Previously all IPC payloads were json serialized ... noticeable once more than a few kilobytes", and "Use custom protocols on the IPC implementation to enhance performance" (blog tauri-20, `web/tauri20blog.txt:177-249`). `tauri::ipc::Response::new(data)` and `Channel<&[u8]>` stream bytes (v2.tauri.app/develop/calling-rust).
- Tauri's own benchmark measures time to DOMContentLoaded including a 3 MB transfer: `tauri_3mb_transfer` 0.779 s on Linux (2026-11-22) vs `electron_3mb_transfer` 0.493 s on Linux (2023-09-24, Electron 25.1.1). These are different dates and runner images, so they are not a clean comparison.
- Relevance is low. The web app talks to the server over WebSocket, not over shell IPC. Shell IPC carries only `desktopBridge` calls.

### Per-platform webview inconsistency

- WebView2 is evergreen Chromium. macOS uses WKWebView, tied to the OS's Safari/WebKit version. Linux uses distro WebKitGTK, "very hard to compile accurate information about" (v2.tauri.app/reference/webview-versions, `web/webviewversions.txt:9-16,246`).
- The Tauri table maps Ubuntu 22.04 to webkitgtk 2.36 (≈Safari 16.0 TP).
- Today T3 Code ships one Chromium (Electron 44) everywhere. With Tauri, the 357k-LOC web app runs on three engines. Some APIs are Windows-only or platform-limited:
  - `additional_browser_args`: unsupported on macOS and Linux
  - browser extensions: Windows only
  - `data_store_identifier`: macOS 14+
  - `proxy_url`: macOS 14+
  - zoom hotkeys: polyfilled outside Windows
  - Source: `web/webviewbuilder.txt:522-591`

## Memory: published measurements

| Source | What it measures | Windows | macOS | Linux |
|---|---|---|---|---|
| Elanis/web-to-desktop-framework-comparison `runner/benchmarks.json` (updated 2026-11-02). Empty app, release build, GitHub CI. Electron `^45.1.0`, Tauri `^2.12.4` | Median of summed memory of the launched process plus its `pidtree` descendants (`runner/runner.js:305-306`, pidusage) | Electron 278.5 MB vs **Tauri 314.9 MB** (Windows Server 2025, EPYC 7763) | Electron 370.3 MB vs Tauri 95.9 MB (macOS 26.6.2, virtual M1) | Electron 596.0 MB vs Tauri 94.3 MB median, **404.6 MB max** (Ubuntu 22.04) |
| Same, "free memory delta" column (README) | Drop in OS free memory before vs during run | README: 110 vs 187 MB. Raw Windows `sysMed` values are negative, so noisy | 111 vs 76 MB | 79 vs 14 MB |
| tauri-apps/benchmark_results (gh-pages JSON). `mprof run -C` peak, children included (`tauri/bench/src/run_benchmark.rs:95-135`) | Peak summed RSS, hello world app, ubuntu-latest | not published (max_memory `{}`) | not published | Tauri hello 444.6 MB (2023-10-22) vs Electron 25.1.1 hello 476.1 MB (2023-09-24). Tauri latest 398.4 MB (2026-11-22). The Electron series stopped 2023-09-24 |

How to read these:

- **Windows: no saving in the empty-app case.** WebView2's process model is the same as Edge's: "A single browser process. One or more renderer processes. Other helper processes, such as the GPU process" (`web/wv2proc.txt:28-33`).
- **macOS is likely undercounted for Tauri.** GUESS, high confidence: WKWebView's WebContent, GPU and Networking processes are XPC services, not `pidtree` children of the app. Electron Helper processes are direct children. The 96 vs 370 MB comparison is probably not like-for-like.
- **The Linux Tauri median hides a late jump to ~404 MB.** You can see it in the `history` array. Tauri's own `mprof -C` peak for Linux (≈398-445 MB) is close to Electron's (≈476 MB). Summed RSS double-counts shared pages in both cases.
- **No published loaded-app (real SPA) numbers were found.** Anything about T3 Code under load is GUESS. Expect the renderer heap of the 357k-LOC React app to dominate, and to be similar on WebView2 and Electron's Chromium. **Nothing was measured locally.**
- **Savings are shell-only.** The Node server is a separate process in both designs (`DesktopBackendConfiguration.ts:574`). The real memory win for the server comes from the rust-anything ports, not from the shell.

## .NET native host

INFERENCE: on Windows a .NET host (WinUI or WPF with WebView2) uses the same WebView2 runtime and process model. It pays the same webview cost; only the host process differs. It shares every macOS and Linux gap above, or has no first-party macOS/Linux webview story at all. No measurement found.

## Conclusion for T3 Code

**Covered by first-party Tauri 2 today:**

- updater: new signed feed format
- deep links: macOS static only
- single instance
- tray: unused
- notifications, including desktop click since plugin 2.6.0
- window state
- dialogs, clipboard, opener (openExternal), autostart and shell: official plugins exist (v2.tauri.app/plugin list)
- custom URI scheme protocol (`protocol.handle`)
- cookies get, set and delete
- per-webview data dir (Windows/Linux) or data store (macOS 14+)
- sidecar process spawning
- fast byte IPC (raw payloads, channels)

**Needs custom Rust plugins or crates:**

- safeStorage → `keyring` crate
- powerMonitor, 24 uses: no plugin found
- desktopCapturer and xa11y screenshots: no plugin found. xa11y is already a native addon.
- Wayland global shortcuts: portal; existing TS logic to port
- Windows registry and managed policy (`ffi-rs`)
- Windows foreground and focus APIs
- **preview CDP on Windows** via WebView2 `CallDevToolsProtocolMethod`
- WebView2 `WebResourceRequested` for header rewrite
- macOS proxy for LoopbackTunnel (macOS 14+)
- permission-request handling per webview
- Clerk auth bridge: community plugin only
- Node sidecar packaging with native addons
- a `desktopBridge` shim for `apps/web`, referenced in 101 files

**No equivalent in Tauri 2 (wry):**

- Preview automation on macOS and Linux: CDP screencast, Input.dispatch*, Emulation, raw CDP relay.
- DOM-embedded `<webview>`: child webviews are native overlays behind the `unstable` flag, with open bugs.
- `webRequest`-style interception of external URLs on macOS and Linux.
- Windows `titleBarOverlay` native caption buttons: not in docs.
- A single consistent engine across platforms.
- The CEF runtime would close the CDP gap, but it is `3.0.0-alpha.6` and gives back the memory and size win.

**Recommendation for the plan:** don't make the Tauri swap a goal of the speed and memory fork. On Windows it shows no measured memory win; the preview feature loses parity on macOS and Linux; and it turns every upstream desktop commit into a manual port. If shell memory matters, measure T3 Code itself first: Electron vs a Tauri prototype on Windows, idle plus one thread plus preview open, summing every process in the tree. Spend the effort on rust-anything ports of the server, which run inside the Node process in both designs.
