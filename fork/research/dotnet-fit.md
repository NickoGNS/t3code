# dotnet-fit: .NET hosts for T3 Code's React UI vs Tauri 2

Date: 2026-11-22. Question: is a .NET native host (instead of Tauri) worth it for the private fork's desktop shell, on speed, memory, 3-OS reach and fit with a Rust-centric fork?

**Verdict:** no. On Windows every candidate, Tauri included, runs the same WebView2 (Chromium), so total memory is set by the webview. I measured a minimal Rust (wry) host against a minimal Photino.NET host on the same WebView2. The .NET host costs +2.6 MB private with NativeAOT and +5.7 MB with JIT. Across the whole process tree the gap is inside run-to-run noise. A .NET host can at best tie Tauri on memory. It cannot beat it. The thin-shell .NET option (Photino) is stale. The maintained ones (Avalonia, Uno, MAUI, WinUI) put a full UI framework under the webview, which adds host memory (Avalonia AOT ships about 37 MB of binaries vs 0.76 MB for wry). It loses on fit too: it adds a third toolchain (Node + .NET + Rust), and the shell is no longer written in the language of `rust/`. Only two .NET options cover all 3 desktop OSes as a usable primary shell: Avalonia NativeWebView, which is the strongest, and Photino, which looks stale. MAUI has no Linux. WinUI 3 is Windows-only. Uno's Linux webview is a separate GTK window under X11.

## 0. What T3 Code's desktop shell needs from a host (repo evidence)

| Need | Evidence |
|---|---|
| Load the existing React SPA plus a JS<->host bridge (preload, IPC) | `apps/desktop/src/window/DesktopWindow.ts:489-499` (preload, contextIsolation, sandbox) |
| An embedded **second browser view**: Electron `<webview>` tag | `apps/desktop/src/window/DesktopWindow.ts:496` `webviewTag: true` |
| That second view is driven over the **Chrome DevTools Protocol** (Playwright relay, screencast frames) | `apps/desktop/src/preview/CdpRelay.ts:1` "Electron allows one debugger per webContents"; the `CdpRelayTarget` interface carries `ackScreencastFrame` and `targetId` ("Playwright keys the main frame by it") |
| Auto-update, including Linux AppImage | `apps/desktop/src/electron/ElectronUpdater.ts:7` `import { AppImageUpdater, autoUpdater } from "electron-updater"`; `apps/desktop/package.json:26,28` electron 44.10.1, electron-updater 6.8.9 |

**This CDP constraint does not depend on the host.** WebView2 exposes CDP: `CallDevToolsProtocolMethodAsync` and `GetDevToolsProtocolEventReceiver` (https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/chromium-devtools-protocol). WKWebView (macOS) and WebKitGTK (Linux) are WebKit, not Chromium, and have no CDP (GUESS: I found no primary page that says so, but the WebView2 CDP page is Edge-specific and both are WebKit). So on macOS and Linux the CDP-driven preview breaks in **every** system-webview host, Tauri and all the .NET options alike. Swapping Tauri for .NET does not fix it. Moving off Chromium on macOS and Linux also brings general WebKit rendering and API differences for the React UI. That applies equally to all candidates below.

## 1. Candidates

### 1.1 WinUI 3 + WebView2 (Windows App SDK)
- **Platforms:** Windows only. WinUI 3 is the Windows path. MAUI uses it for its Windows head: "Windows 11 and Windows 10 version 1809 or higher, using WinUI 3" (https://learn.microsoft.com/en-us/dotnet/maui/supported-platforms).
- **Engine:** WebView2 (Chromium). Process model: "A single browser process. One or more renderer processes. Other helper processes, such as the GPU process" (https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model).
- **SPA + bridge:** yes. Host-injected script through `ExecuteScriptAsync` (https://learn.microsoft.com/en-us/microsoft-edge/webview2/get-started/winui). Messaging uses `chrome.webview.postMessage` -> `WebMessageReceived`, plus `SetVirtualHostNameToFolderMapping` for local assets. Uno's WinUI-API mirror documents the same calls (https://platform.uno/docs/articles/controls/WebView.html). I did not read the dedicated WebView2 interop page, so `AddHostObjectToScript` is GUESS.
- **Second browser view:** yes. Several WebView2 controls can share one environment and user data folder, and so one process group: "If you create multiple CoreWebView2Environment objects that are configured the same way (including sharing the same user data folder), they will represent the same ... collection of processes" (process-model page). CDP: yes.
- **NativeAOT:** supported since Windows App SDK 1.6: "Projects should instead simply set PublishAot to true unconditionally". Caveats from the same page: "Dependency packages that have not yet adopted AOT support may exhibit runtime issues", and "Apps compiled with Native AOT might sometimes experience a hanging issue after page navigation due to a race condition in the .NET runtime's GC thread" (https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/release-notes/windows-app-sdk-1-6). Current SDK release is v2.7.0, 2026-11-17 (`gh api repos/microsoft/WindowsAppSDK/releases`).
- **Updater:** MSIX / App Installer, or Velopack (below).
- **Fit:** fails the 3-OS requirement. At most it could be a Windows-only shell beside Tauri, which doubles the shell code for no memory gain (section 2).

### 1.2 .NET MAUI: BlazorWebView and HybridWebView
- **Platforms:** "Android 5.0 ..., iOS 11 ..., macOS 11 or higher, using Mac Catalyst, Windows 11 and Windows 10 version 1809 or higher, using WinUI 3", plus Tizen from Samsung. **No Linux** (https://learn.microsoft.com/en-us/dotnet/maui/supported-platforms). **Disqualified for a 3-OS desktop app.**
- **Engine:** Windows WebView2, Android `android.webkit.WebView`, iOS/Mac Catalyst `WKWebView` (https://learn.microsoft.com/en-us/dotnet/maui/user-interface/controls/hybridwebview).
- **SPA + bridge:** BlazorWebView renders Razor components, which is wrong for a React app. **HybridWebView** is the right control: it "enables hosting arbitrary HTML/JS/CSS content ... if you have an existing React JS app, you could host it in a cross-platform .NET MAUI native app". The bridge is `InvokeJavaScriptAsync`, `window.HybridWebView.InvokeDotNet` and raw messages (same page). Request interception is uneven: iOS and Mac Catalyst "do not allow interception of http and https requests", and Android "does not support custom schemes" (same page).
- **NativeAOT:** iOS and Mac Catalyst only. The publish commands listed are only `net9.0-ios` and `net9.0-maccatalyst` (https://learn.microsoft.com/en-us/dotnet/maui/deployment/nativeaot). The .NET AOT table marks MacCatalyst "Experimental support" (https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/). Also: "By default, the HybridWebView control won't be available when full trimming or Native AOT is enabled" unless a feature switch is set (hybridwebview page). The MAUI Windows head is therefore JIT. In my measurement JIT costs +5.7 MB host private vs Rust (section 2).
- **Second browser view:** a second HybridWebView or WebView in the page is possible. CDP only on Windows.
- **Maturity:** high (MAUI 11.0.10, 2026-11-11). Linux is missing.

### 1.3 Photino.NET
- **Platforms and engine:** "On Windows it uses the Chromium Edge based WebView2 control, on macOS it uses Safari's WKWebView and on Linux it uses WebKitGTK+ 2" (https://www.tryphotino.io/). The GitHub README still says "WebKit-based browser control for Windows", which is inaccurate. The site is correct, and my build ships `WebView2Loader.dll`.
- **SPA + bridge:** yes. `LoadRawString`, `Load(Uri)`, `SendWebMessage`, `WebMessageReceivedHandler`, and up to 16 custom schemes (`PhotinoWindow.NET.cs:1221,1520,1582,2382,2470` at `tryphotino/photino.NET@main`). Raw string messages only, no typed RPC.
- **Second browser view:** none. The API is one `PhotinoWindow` per webview. The source file has only the `PhotinoWindow` class and no child-webview API. A second view would need a second window.
- **NativeAOT:** works on Windows. **Measured:** `dotnet publish -c Release -r win-x64` with `PublishAot=true` on SDK 11.0.100 / net11.0 printed no trim or AOT warnings and produced a 1.5 MB `photinohost.exe` that ran. macOS and Linux AOT: a community PR claimed ".NET 7 AOT works on win-x64, win-arm64, and linux-x64" (tryphotino/photino.NET#130). Unverified by me: GUESS.
- **Memory claims:** the vendor chart is "Photino for .NET 1.5.5 / Electron 12.0.0" (tryphotino.io). That is stale marketing. Ignore it.
- **Maturity: weak.** Last release v4.0.16 on 2025-01-23. Last code commit 2025-01-23. The only 2026 commit is a README edit on 2026-03-26. 1.36k stars. Apache-2.0. The csproj targets only `net8.0;net9.0` (`gh api repos/tryphotino/photino.NET/...`).
- **Updater:** none built in. Use Velopack.

### 1.4 Avalonia + NativeWebView (Avalonia.Controls.WebView)
- **Platforms and engine:** Windows WebView2, macOS/iOS WKWebView, Linux "WPE WebKit when it is installed and WebKitGTK otherwise", plus Android. Not in the browser. "Ubuntu does not package WPE WebKit ... NativeWebView falls back to WebKitGTK" (https://docs.avaloniaui.net/docs/app-development/embedding-web-content, https://docs.avaloniaui.net/controls/web/nativewebview). Composition: "supports NativeControlHost for native handles and composition host for offscreen buffers" (GitHub README). The offscreen path (WPE, SHM) avoids Linux airspace problems.
- **SPA + bridge:** yes. `Navigate`, `NavigateToString`, `InvokeScript`, `WebMessageReceived`, `WebResourceRequested` (with header editing) and `NewWindowRequested` (nativewebview page). `TryGetPlatformHandle()` gives raw `ICoreWebView2` / `WKWebView` / `WebKitWebView` handles for anything missing (embedding page).
- **Second browser view:** yes. It is a normal control, so you can place two. `NativeWebDialog` is the separate-window version. CDP is reachable on Windows through the WebView2 handle.
- **Feature gaps on Linux:** `TryGetCommandManager`, print and PDF "Not yet implemented" (nativewebview platform table).
- **NativeAOT:** the official desktop sample sets `<PublishAot Condition="'$(Configuration)' == 'Release'">true</PublishAot>` (`samples/Avalonia.Controls.WebView.Samples.Desktop/...csproj:5`). Library TFMs are `net8.0;net10.0;net10.0-android;net10.0-browser` (`src/Avalonia.Controls.WebView/Avalonia.Controls.WebView.csproj:3`). **Measured (Windows):** a minimal Avalonia 12.1.6 + Fluent + NativeWebView 12.1.2 app published with `PublishAot=true` on net11.0 with no trim or AOT warnings. Output: an 18.1 MB `avaloniahost.exe` plus `libSkiaSharp.dll` 11.6 MB, `av_libglesv2.dll` 5.4 MB and `libHarfBuzzSharp.dll` 1.8 MB, about 37 MB of binaries vs 0.76 MB for wry. AOT on macOS and Linux: GUESS (likely, given the sample).
- **Maturity:** MIT, 12.1.2 released 2026-11-12, 9 releases, 804 commits, 134 stars (`gh api`). GUESS: formerly the paid "Accelerate" WebView. The only evidence is a v11 docs URL `v11.docs.avaloniaui.net/accelerate/components/webview` seen in search results. Young as open source, but actively shipped by the Avalonia team. **This is the best .NET option, but it is a full UI framework (Skia, compositor, render thread) under the webview, not a thin shell.**

### 1.5 Uno Platform WebView2
- **Platforms and engine:** Windows (Skia) uses WebView2, the only backend, `WebView2Aot`, "required in order to use WebView2 with Native AOT". macOS (Skia) uses WebKit via P/Invoke. iOS uses WKWebView. Android uses Android WebView. Linux (X11) is "a GTK WebKit.WebView hosted in a separate window". On Wayland it needs `GDK_BACKEND=x11`. Linux request interception: "Not implemented" (https://platform.uno/docs/articles/controls/WebView.html).
- **SPA + bridge:** yes, through the WinUI WebView2 API: `ExecuteScriptAsync`, `WebMessageReceived`, `SetVirtualHostNameToFolderMapping`. But JS must branch per OS (`chrome.webview` / `unoWebView` / `webkit.messageHandlers`) (same page).
- **NativeAOT:** Windows yes (`WebView2Aot`). Others not checked: GUESS.
- **Maturity:** high for the framework (Uno 7.0.65, 2026-11-13, 10.1k stars). The Linux webview story is the weakest of the three cross-platform options. **Weak as a primary shell on Linux.**

### 1.6 Updater story (all .NET hosts)
No .NET host includes an updater like `tauri-plugin-updater`. The practical choice is **Velopack**: "supports building packages for Windows, OSX, and Linux ... delta packages", "written in Rust", with SDKs for C#, Rust and JS (https://github.com/velopack/velopack, https://docs.velopack.io/). v1.3.39, 2026-10-17. Velopack also ships a Rust SDK, so the updater does not separate .NET from Tauri. For comparison, Tauri's own updater needs signed bundles (`signature` key required) and reuses NSIS/MSI on Windows and `.app.tar.gz` on macOS (https://v2.tauri.app/plugin/updater/).

## 2. Measurement: host overhead on the same WebView2 (Windows 11, this machine)

Setup (`scratchpad/bench-dotnet-fit/`): the same 216-byte `index.html`, loaded as a raw string. One window, one webview.
- `wryhost.exe`: Rust, wry 0.57 + tao 0.37 (Tauri's webview and window layers), release, LTO, stripped. 759 KB.
- `photinohost.exe`: Photino.NET 4.0.16, net11.0, NativeAOT. 1.5 MB, plus `Photino.Native.dll` 309 KB and `WebView2Loader.dll` 166 KB.
- `photinohost` JIT: the same code, framework-dependent, `PublishAot=false`.
- `aotidle.exe`: an empty NativeAOT console app (`Thread.Sleep(Infinite)`), to isolate the bare .NET AOT runtime.

`measure.ps1`: start the exe, wait 15 s, take 3 samples 2 s apart. Report the host PID, then the host plus all descendants (WebView2 browser, renderer, GPU, utility), found by walking `ParentProcessId`. Two runs each.

| Host | Host private | Host WS | Host threads | Tree procs | Tree private | Tree WS |
|---|---|---|---|---|---|---|
| wry (Rust) | 4.1 MB | 23.4-24.4 MB | 11 | 8 | 150.4-155.6 MB | 348-361 MB |
| Photino NativeAOT | 6.7 MB | 29.2-29.7 MB | 13 | 7 | 154.1-161.3 MB | 342-354 MB |
| Photino JIT (CoreCLR) | 9.8 MB | 43.5-43.8 MB | 15 | 7 | 156.4-160.6 MB | 357-370 MB |
| bare .NET AOT console | 3.7 MB | 11.5 MB | 6 | - | - | - |

Raw lines (command `& measure.ps1 -Exe ... -Label ...`):
```
wry run2 s1: window=575ms host priv=4.1MB ws=23.4MB threads=11 | tree n=8 priv=150.4MB ws=347.8MB
photinoAOT run2 s1: window=187ms host priv=6.7MB ws=29.2MB threads=13 | tree n=7 priv=154.1MB ws=341.7MB
photinoJIT run2 s1: window=202ms host priv=9.8MB ws=43.5MB threads=15 | tree n=7 priv=160.6MB ws=369.6MB
aotidle console: priv=3.7MB ws=11.5MB threads=6
```

**Avalonia attempt (unmeasured):** `avaloniahost.exe` (NativeAOT) launched and created its `avaloniahost.exe.WebView2` user data folder. By the 15 s sample point its process tree was gone (all samples 0). On the second launch Windows refused it: "Operation did not complete successfully because the file contains a virus or potentially unwanted software". Defender removed the exe. This is probably a false positive on an unsigned 18 MB AOT binary (GUESS). Per timebox, not debugged and not bypassed. Avalonia host memory is therefore **GUESS: above Photino's 6.7 MB**, since it loads Skia, ANGLE (`av_libglesv2`), HarfBuzz and a compositor on top of the same WebView2 group. Likely tens of MB. Unmeasured.

Reading:
- wry's tree has 8 processes and Photino's has 7 (one extra WebView2 helper). wry's tree private total is still the lowest.
- The WebView2 process group is about 146-151 MB private / about 320 MB WS for an almost empty page. That is **about 96% of the tree** for every host.
- The host delta: .NET AOT is +2.6 MB private / +5-6 MB WS over Rust. .NET JIT is +5.7 MB private / +20 MB WS. Run-to-run tree variance (about 5-7 MB) is larger than the AOT delta.
- For scale: the Electron **main process alone** in the live T3 app is about 160 MB private / 190 MB WS (sibling note `research/live-memory-baseline.md`). Any of these hosts removes most of that. The choice between Rust and .NET recovers only a few MB more.
- Startup: the "window" times measure only until `MainWindowHandle` is set. They are dominated by cold cache (the first run of each is 0.8-1.6 s, the second 0.2-0.6 s), so this is **not** a valid startup comparison. GUESS: NativeAOT .NET and Rust both start in tens of ms. WebView2 environment creation dominates first paint for both.
- Caveats: trivial page, no real host logic. A real .NET host that does JSON bridging grows a GC heap. A real Rust host grows with its own allocations. GUESS: the gap stays in single-digit to low-tens of MB, never near the webview's 150 MB+ with the real React app loaded. macOS and Linux were not measured: GUESS that the same pattern holds (WKWebView/WebKitGTK dominate, host delta of a few MB).

## 3. Head-to-head vs Tauri 2

| | Tauri 2 | Best .NET (Avalonia NativeWebView) | Photino.NET | MAUI HybridWebView | WinUI 3 | Uno |
|---|---|---|---|---|---|---|
| Win / mac / Linux | yes / yes / yes (WebView2 / WKWebView / webkitgtk; https://v2.tauri.app/concept/process-model/) | yes / yes / yes (WPE or GTK) | yes / yes / yes | yes / yes (Catalyst) / **no** | yes / no / no | yes / yes / X11 separate window |
| Engine per OS | the same system webviews for all candidates | same | same | same, no Linux | WebView2 | same |
| Host idle memory (Win) | measured: Rust host 4.1 MB priv (wry) | GUESS: well above 6.7 MB (Skia + ANGLE + compositor; 37 MB of binaries measured; memory unmeasured) | measured: 6.7 MB priv AOT, 9.8 MB JIT | GUESS: above Photino-JIT 9.8 MB (WinUI XAML + Windows App SDK, JIT on Windows) | GUESS: above Photino-AOT (WinUI XAML), AOT possible | GUESS: above Photino (Skia), AOT on Windows |
| Total memory | webview-bound | webview-bound + UI-framework overhead | webview-bound, +2-3 MB | webview-bound + framework | same | same |
| Multi-webview in one window | `Window::add_child` needs Cargo feature `unstable`, desktop only (https://docs.rs/tauri/latest/tauri/window/struct.Window.html) | yes, stable control | no | yes | yes | yes |
| CDP for the preview | Windows only (WebView2) | Windows only | Windows only | Windows only | yes | Windows only |
| Updater | built-in signed updater plugin | Velopack (external) | Velopack | Velopack / store | MSIX / Velopack | Velopack |
| Toolchains in the fork | Node + Rust (shell in the same language as `rust/`) | Node + Rust + .NET | same as Avalonia | same | same | same |
| Maturity | 113k stars, tauri v2.12.7 on 2026-11-18 | MIT since 12.x, 12.1.2 on 2026-11-12 | stale (last release 2025-01) | high, no Linux | high, Windows-only | high, weak Linux webview |

**Can a .NET host ever beat Tauri on memory?** Not meaningfully. Both put the same OS webview behind a thin host. The webview is about 96% of the tree even for an empty page. The .NET part is a tracing-GC runtime with extra threads (13-15 vs 11 measured). In the best case (NativeAOT, minimal allocations) it lands within noise of Rust, but measured on Windows it was still a few MB *above* Rust and never below. A .NET host could look better only if a given Tauri app did more work in its host than the .NET app. That is a property of the app code, not the framework.

**Fit with the Rust-centric fork:** Tauri wins clearly, though not because the shell calls the ported units. rust-anything bridges ported TS units into the **Node server process** (`apps/server`), so neither shell calls them in-process today. Tauri's real advantages:
- One toolchain fewer in CI and in the upstream sync loop (Node + Rust vs Node + Rust + .NET).
- The `apps/desktop` port (about 48k LOC of Electron/Effect shell, which upstream changes about 557 times per 90 days) is written in the same language as `rust/`, so the same people and tools review it.
- It keeps open the option of hosting a fully ported Rust server inside the Tauri core later.

A .NET shell also needs NativeAOT trim discipline on every .NET dependency.

**Where .NET is better:** only in multi-webview. Avalonia's NativeWebView is a stable control, while Tauri's `add_child` sits behind `unstable`. That matters for the second-browser-view feature, but it does not decide the choice: the preview's CDP dependency already breaks on macOS and Linux for both. GUESS: on the Tauri side the preview can be a separate webview window, or Windows-only CDP plus a reduced WebKit preview elsewhere.

## 4. Recommendation
1. Take Tauri 2 as the shell. Do not build a .NET host. The best case is about memory parity, and the fit is worse.
2. If a .NET shell is ever needed (for example a Windows-only enterprise build), use Avalonia + NativeWebView with NativeAOT and Velopack. Skip Photino (stale), MAUI (no Linux) and Uno (X11-window webview on Linux).
3. Plan the preview/CDP feature on its own merits. It breaks on macOS and Linux whichever host is chosen.

## Sources actually read
- https://learn.microsoft.com/en-us/dotnet/maui/supported-platforms
- https://learn.microsoft.com/en-us/dotnet/maui/user-interface/controls/hybridwebview
- https://learn.microsoft.com/en-us/dotnet/maui/deployment/nativeaot
- https://learn.microsoft.com/en-us/aspnet/core/blazor/hybrid/?view=aspnetcore-9.0
- https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/
- https://learn.microsoft.com/en-us/windows/apps/windows-app-sdk/release-notes/windows-app-sdk-1-6
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/chromium-devtools-protocol
- https://learn.microsoft.com/en-us/microsoft-edge/webview2/get-started/winui
- https://www.tryphotino.io/ and https://github.com/tryphotino/photino.NET (plus `gh api` on its csproj, PhotinoWindow.NET.cs, issue #130, commits)
- https://docs.avaloniaui.net/controls/web/nativewebview, https://docs.avaloniaui.net/docs/app-development/embedding-web-content, https://github.com/AvaloniaUI/Avalonia.Controls.WebView (plus `gh api` on its csproj files)
- https://platform.uno/docs/articles/controls/WebView.html
- https://v2.tauri.app/concept/process-model/, https://v2.tauri.app/reference/webview-versions/, https://v2.tauri.app/plugin/updater/, https://docs.rs/tauri/latest/tauri/window/struct.Window.html
- https://github.com/velopack/velopack, https://docs.velopack.io/
