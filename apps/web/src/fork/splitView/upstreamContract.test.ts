// @effect-diagnostics nodeBuiltinImport:off - reads upstream source files on disk.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const webSrc = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "../..");
const read = (file: string) => NodeFS.readFileSync(NodePath.join(webSrc, file), "utf8");

// Upstream facts the split view reuses without an edit, then the marker of each patch it carries
// (fork/PATCHES.md S1-S10). A merge that changes a fact or resolves a patch away fails here.
const contract: ReadonlyArray<readonly [file: string, fact: string, pattern: RegExp]> = [
  [
    "components/chat/threadContextDrag.ts",
    "drop event name",
    /export const THREAD_CONTEXT_DROP_EVENT\b/,
  ],
  [
    "components/chat/threadContextDrag.ts",
    "drag ghost hook",
    /export function useThreadContextDragGhost\(/,
  ],
  [
    "components/chat/threadContextDrag.ts",
    "drop target props",
    /export function threadContextDropTargetProps\(/,
  ],
  ["components/chat/threadContextDrag.ts", "drop target attribute", /"data-thread-context-drop"/],
  ["components/chat/threadContextDrag.ts", "hover attribute", /"data-thread-context-over"/],
  [
    "components/chat/threadContextDrag.ts",
    "drop hit test at the pointer",
    /elementFromPoint\(point\.x,\s*point\.y\)\s*\?\.closest/,
  ],
  [
    "components/chat/threadContextDrag.ts",
    "drop dispatches on the found target",
    /target\.dispatchEvent\(\s*new CustomEvent\(THREAD_CONTEXT_DROP_EVENT/,
  ],
  [
    "components/chat/ChatComposer.tsx",
    "composer is a drop target",
    /\{\.\.\.threadContextDropTargetProps\(\)\}/,
  ],
  [
    "components/chat/backgroundThread.ts",
    "stand-down context",
    /export const BackgroundThreadContext\b/,
  ],
  ["lib/workspaceFocus.ts", "unavailable marker", /data-workspace-unavailable/],
  ["index.css", "controls top variable", /--workspace-controls-top:/],
  ["index.css", "controls right variable", /--workspace-controls-right:/],
  ["index.css", "native controls inset variable", /--workspace-native-controls-inset:/],
  ["index.css", "drag region", /\.drag-region\s*\{\s*-webkit-app-region:\s*drag;/],
  [
    "components/ui/sidebar.tsx",
    "titlebar content inset variable",
    /"--workspace-titlebar-content-left"/,
  ],
  [
    "components/ui/sidebar.tsx",
    "sidebar inset is a main",
    /<main[\s\S]{0,400}data-slot="sidebar-inset"/,
  ],
  ["components/ThreadRouteView.tsx", "thread renders in a sidebar inset", /<SidebarInset\b/],
  ["rightPanelStore.ts", "side chat host lookup", /export function rightPanelHostRef\(/],
  ["lib/sideChatPane.ts", "side chat open route", /export function resolveThreadOpenRoute\(/],
  ["composerHandleContext.ts", "composer handle context", /export const ComposerHandleContext\b/],
  ["routes/_chat.tsx", "S1 split host", /<ThreadSplitView\b/],
  ["routes/_chat.tsx", "S1 host stays while split", /shownTarget \|\| splitActive/],
  ["components/ThreadRouteView.tsx", "S2 standDown prop", /standDown = background/],
  [
    "components/ThreadRouteView.tsx",
    "S2 stand-down context",
    /<BackgroundThreadContext value=\{standDown\}>/,
  ],
  ["components/ThreadRouteView.tsx", "S2 redirects stand down", /\{standDown \? null : redirect\}/],
  [
    "components/ThreadRouteView.tsx",
    "S2 missing-thread navigate stands down",
    /environmentHasAnyThreads && !standDown/,
  ],
  [
    "components/ChatView.tsx",
    "S3 window-focus refocus gate",
    /embedded \|\|\s*backgroundThread \|\|\s*!activeThread\?\.id/,
  ],
  [
    "components/ChatView.tsx",
    "S3 desktop snapshot focus gate",
    /embedded \|\|\s*backgroundThread\s*\? undefined\s*: subscribeSnapShotComposerFocus/,
  ],
  [
    "components/chat/useFocusComposerOnThreadOpen.ts",
    "S4 thread-open focus gate",
    /\|\| isBackground\(\)\) return;/,
  ],
  [
    "components/chat/usePasteToFocusComposer.ts",
    "S5 paste gate",
    /if \(!activeThreadId \|\| background\) return;/,
  ],
  [
    "components/pullRequest/LinkPullRequestDialog.tsx",
    "S6 dialog host gate",
    /threadRef === null \|\| background \|\|/,
  ],
  [
    "components/chat/useThreadFindPositionReader.ts",
    "S7 find attach gate",
    /!timelineViewportElement \|\| background/,
  ],
  [
    "components/chat/timelineViewport.ts",
    "S8 scroll keys skip unavailable panes",
    /closest\('\[data-workspace-unavailable="true"\]'\)/,
  ],
  ["components/Sidebar.tsx", "S9 menu item", /showWithOpenInSplit\(api, threadRef\)\(/],
  ["components/Sidebar.tsx", "S9 menu handler", /clicked\.value === OPEN_IN_SPLIT_MENU_ID/],
  ["components/Sidebar.tsx", "S10 draft drag ref", /draftDropRefFromDragId\(key\)/],
  ["components/Sidebar.tsx", "S10 draft menu item", /showDraftWithOpenInSplit\(\s*api,\s*draftId/],
  ["components/Sidebar.tsx", "S10 draft menu handler", /case OPEN_IN_SPLIT_MENU_ID:/],
  [
    "components/sidebar/SidebarDraftBlock.tsx",
    "S10 draft row drag source",
    /useDraggable\(\{\s*id: draftDragId\(draftId\)/,
  ],
];

describe("split view upstream contract", () => {
  it.each(contract)("%s keeps the %s", (file, _fact, pattern) => {
    expect(read(file)).toMatch(pattern);
  });
});
