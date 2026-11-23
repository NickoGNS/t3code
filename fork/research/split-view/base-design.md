# Candidate 2: contained panes

Thesis: each pane is a containment boundary. CSS, DOM markers and one focus guard make every ChatView behave as if it owned the window. Upstream files are patched only where a window-level listener or a global atom writes state that containment can't reach. **ChatView.tsx gets zero edits.** In total 7 upstream files get small, stable hunks.

## Problem

We want N threads (from any project or environment) side by side in a tiling layout: drop from the sidebar, split either axis, nest, resize. Today exactly one ChatView is mounted, by the `_chat` layout through `ThreadRouteView`. That is the only parent that survives route swaps (`ThreadRouteView.tsx:48-53`). ChatView holds a dozen "I am the only one" assumptions:

- window keydown, paste and focus listeners
- the shared composer handle ref
- fixed-position titlebar controls
- the Electron header drag region
- the find timeline slot
- workspaceFocus "first match in DOM"
- global-atom dialog hosts

Constraints from grounding:

- The fork merges about 110 upstream commits a day. ChatView.tsx (about 4,250 lines) is the hottest file.
- Every upstream edit goes in `fork/PATCHES.md`, which holds one entry today.
- Upstream already has a stand-down switch, `BackgroundThreadContext`, documented as "global shortcuts and listeners stand down". It covers most listeners but not focus, paste, the titlebar or dialogs.
- The sidebar already has a drop channel (`threadContextDrag.ts`) that hit-tests `[data-thread-context-drop]` at release.

## Usage (caller's view)

User README:

- Drag a thread out of the sidebar (or out of the command palette) over the chat. An overlay shows what release will do:
  - Near an edge: that half lights up, and release splits the pane on that side.
  - In the middle: the pane tints, and release opens the thread in that pane.
  - Over a composer: the composer highlights as today, and release adds the thread as context.
- Several selected threads dropped on an edge open as several panes on that side.
- A thread that's already open in a pane never opens twice:
  - Dropping it on an edge moves its pane there (no reload).
  - Dropping it in the center, or clicking it in the sidebar, focuses its pane.
- Right-click a thread, then **Open in split**. It splits the focused pane to the right (or below, if the pane is tall).
- Click anywhere in a pane to focus it. The URL, sidebar highlight, shortcuts, paste and Find follow the focused pane.
- Drag a divider to resize. Arrow keys work on a focused divider.
- Close a pane with the × at its top-right. The layout survives reload.

Upstream call sites (the whole fork surface they see):

```tsx
// routes/_chat.tsx (P1): the one render swap
{shownTarget ? (
  <ThreadSplitView target={shownTarget} background={modalOpen} />
) : modalOpen ? (
```

```tsx
// components/Sidebar.tsx, single-thread context menu (P7)
api.contextMenu.show(
  withOpenInSplitItem(buildThreadActionMenuItems({/* unchanged */}), threadRef),
  position,
  source,
);
// ...
if (clicked._tag === "Failure" || clicked.value === null) return;
if (clicked.value === OPEN_IN_SPLIT_MENU_ID) return void openThreadInSplit(router, threadRef);
```

```tsx
// fork/threadSplit/ThreadSplitView.tsx: how each pane mounts
<ComposerHandleContext value={focused ? sharedComposerRef : ownComposerRef}>
  <ThreadRouteView
    target={leaf.target}
    background={background}
    standDown={background || !focused}
  />
</ComposerHandleContext>
```

```ts
// fork/threadSplit/layout.test.ts: the pure ops read like the README
let l = applyRouteEvent(null, server(A)); // one pane: A
l = dropTargets(l, l.focusedLeafId, { kind: "edge", side: "right" }, [server(B)]);
// root = split(row, [A, B]); focused = B
l = applyRouteEvent(l, server(A)); // sidebar click on A: focus A, tree unchanged
l = applyRouteEvent(l, server(C)); // sidebar click on C: A's pane now shows C
```

## Shape

### Data (layout.ts, pure)

- **The tree is n-ary with weights.** `PaneNode = LeafNode | SplitNode`. `SplitNode.children: readonly [SplitChild, SplitChild, ...SplitChild[]]`. Each `SplitChild = { weight, node }`, so a 0- or 1-child split is unrepresentable, and sizes can't disagree in length with children (per encode-lessons-in-structure).
  - Weights are relative (flex-grow). There is no "sums to 1" invariant to drift.
  - `normalize` (run by every op) collapses single-child splits and flattens a child split that has its parent's axis. A tree therefore has one canonical form, and an edge drop on a row's sibling just adds a column, the way VS Code does.
- **Leaves hold upstream's `ThreadRouteTarget`** (server or draft), so a pane renders through `ThreadRouteView` with no adapter.
- **`LeafId` is a monotonic branded number.** Render order is sorted by id, which is creation order. The DOM order of existing panes therefore never changes. That matters: moving a DOM node reloads iframes and webviews (preview panel), and re-parenting remounts ChatView and xterm.
- **`SplitLayout = { root, focusedLeafId, nextSeq, lastRouteKey }`.**
- **Invariants:**
  - Encoded in types: at least 2 children; weight paired with its child; `PaneDrop` can't carry a "context" drop.
  - Kept by ops and checked by `assertLayout` in tests: unique LeafIds, unique target keys (dedupe), focus inside the tree, axis alternation, weights finite and > 0.
- **Ops:** each takes a valid layout and returns a valid layout. Every op is idempotent: running it twice gives the same layout (per make-operations-idempotent).
  - `applyRouteEvent`
  - `focusLeaf`
  - `dropTargets`: center replace, edge split, move of an already-open thread, multi-target. It is the single entry point for drops, the menu and moves.
  - `closeLeaf`
  - `resizeSplit`
  - Geometry helpers: `layoutGeometry`, `resolveDropZone`, `preferredSplitSide`.
  - Boundary helpers: `withoutDraftLeaves`, `parseSplitLayout`.
- **Interface depth:** callers never build or walk nodes. The store calls five ops, and the host reads two geometry functions. All tree surgery, dedupe and focus repair stay inside.

### Ownership, route and persistence

- **One owner.** `threadSplitStore.ts` holds `layout` and is the only writer. Its inputs are route events (from the host) and user actions (pointer focus, drop, menu, close, resize). That is two inputs to one reducer, not two owners.
- **The route is the focused pane.** It's applied as an event, once per change (`lastRouteKey`):
  - The target is open in a leaf: focus that leaf (dedupe).
  - Otherwise: the focused leaf shows the target. A sidebar click, back/forward, a parent-thread link, a citation reveal, draft promotion, and ThreadRouteView's own redirects all keep working, because the focused pane behaves exactly like today's single view.
  - The host derives `applyRouteEvent(stored, target)` during render. The ChatView therefore gets the new thread in the same render as today. A layout effect writes it back before any input event can act on the stale copy.
- **User focus goes the other way.** It sets `focusedLeafId` synchronously, then calls `navigate(target, { replace: true })`.
  - Why focus is stored, not derived from the route: click a parent-thread link in unfocused pane B. The focus navigation and the link navigation can collapse into one route update. A route-only rule would then replace the thread in pane A. With stored focus, B is already focused when the link's route arrives, so B shows the parent.
- **Persistence.** It uses zustand `persist` like `rightPanelStore.ts:777`, key `t3code-fork:thread-split:v1`.
  - `partialize` drops draft leaves and `lastRouteKey`.
  - `merge` runs `parseSplitLayout`. Invalid data means a single pane (per boundary-discipline).
  - On load the URL wins through the same `applyRouteEvent`.
- **Non-thread routes.** On routes with no shown thread (`/`, `/pull-requests`, `/issues`, `/new`), `_chat` renders its `<Outlet/>`, so panes unmount. The stored layout stays and comes back on the next thread route; panes remount there and lose scroll. Settings and Usage keep panes mounted as background, as today.

### Mounting without remounts

- **Flat render.** The root renders `leaves.map(leaf => <SplitPane key={leaf.id}>)`, absolutely positioned at `%` rects from `layoutGeometry`.
  - Split, move, close and resize change only wrapper styles. No ChatView remounts.
  - One pane uses the same keyed list, so the first split keeps the original ChatView.
  - The inner `ThreadRouteView` element is memoized on `(target, background, standDown)`, so divider drags don't re-render ChatView.
- **Same component in both roles.** Every pane is `ThreadRouteView`, focused or not. A focus flip changes props only; it never swaps component types (which would remount).

### How unfocused panes stand down

| Concern                                                                                                                        | Mechanism                                                                                                                                                                                                                                                                                                                                                              | Upstream edit |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| useChatShortcuts, open-favorite, desktop menu actions, composer window listeners, stash, pending-input keys, selection toolbar | `BackgroundThreadContext=true` through `standDown`                                                                                                                                                                                                                                                                                                                     | P2            |
| Route redirects and `navigate("/")` on a missing or hidden thread                                                              | suppressed by `standDown`; the pane shows a "not available" placeholder with ×                                                                                                                                                                                                                                                                                         | P2            |
| Composer handle (CommandPalette, FileBrowserPanel, composerEventScope)                                                         | shared ref to the focused pane, own `useRef` per other pane (not `null`: peer panes have right panels that insert into their own composer)                                                                                                                                                                                                                             | none          |
| Focus restore on thread open (`restoreFocusOnThreadEnter` writes `enteredThreadKey` and `pendingFocus` singletons)             | gate read at effect run time, so only the focused pane enters. Gaining focus doesn't re-run it, so the user's click target keeps focus                                                                                                                                                                                                                                 | P3            |
| Window-focus refocus (inline, ChatView 2257-2296)                                                                              | focus guard: programmatic focus landing in an unfocused pane is sent back with `requestWorkspaceFocus({area:"composer"})`                                                                                                                                                                                                                                              | none          |
| Paste-to-composer (window capture; writes through the handle without focus; capture order can't be preempted)                  | gate on BackgroundThreadContext                                                                                                                                                                                                                                                                                                                                        | P4            |
| Titlebar controls (`fixed`, `z-50`, positioned by `--workspace-controls-*`)                                                    | `contain: layout` on panes while split makes each pane the containing block, so every pane gets its own controls at its own top-right. These toggle that pane's own right panel, which is the correct per-pane behavior. CSS resets `--workspace-controls-top` off the top row and `--workspace-native-controls-inset`/`--workspace-controls-right` off the right edge | none          |
| Header Electron drag region                                                                                                    | `[data-split-pane]:not([data-edge-top]) .drag-region { -webkit-app-region: initial }` (`initial`, per the index.css:1833 note)                                                                                                                                                                                                                                         | none          |
| Collapsed-sidebar header inset (`--workspace-titlebar-content-left`)                                                           | reset on panes not at the top-left                                                                                                                                                                                                                                                                                                                                     | none          |
| `SidebarInset` is `h-svh`                                                                                                      | `[data-split-pane] > [data-slot=sidebar-inset] { height: 100% }`. Unlayered CSS beats Tailwind's utilities layer                                                                                                                                                                                                                                                       | none          |
| workspaceFocus (F6, focus requests, focus-loss recovery pick the first visible area)                                           | `data-workspace-unavailable="true"` on unfocused panes. This existing marker means exactly "workspace focus must not land here" (`workspaceFocus.ts:38`, observed at 351)                                                                                                                                                                                              | none          |
| Find (`attachedTimeline` single slot, `threadFindStore.ts:58`)                                                                 | key the slot by threadKey. Find opens only via gated shortcuts or the focused header, and `retainThreadFindForRoute` closes it when focus (the route) moves                                                                                                                                                                                                            | P6            |
| LinkPullRequestDialogHost (global atom, no thread filter: N stacked modals)                                                    | host returns null under BackgroundThreadContext                                                                                                                                                                                                                                                                                                                        | P5            |
| ExpandedImageDialogHost, DeviceSetupDialogHost                                                                                 | already filtered by threadKey, and dedupe means one pane per thread                                                                                                                                                                                                                                                                                                    | none          |
| Sidebar active row                                                                                                             | shows the route thread, which is the focused pane                                                                                                                                                                                                                                                                                                                      | none          |
| Side chats                                                                                                                     | drops go through `resolveThreadOpenRoute`, which opens a side chat as its parent's tab, never as a peer pane                                                                                                                                                                                                                                                           | none          |

**Focus switching rules.**

- Pane focus switches on **pointerup** when the gesture started in the same pane, or on a **user-initiated focusin**: a pointerdown in that pane less than 1 s earlier, or a Tab, Shift+Tab or F6 keydown less than 300 ms earlier. Ordinary typing never counts, so a programmatic focus that lands while the user types can't flip panes.
- It does not switch on pointerdown. Marking the old pane unavailable before workspaceFocus's focusout `recover` rAF makes that rAF pull focus into the new pane's composer, which kills a text drag-selection.
- A click on a button or the composer in pane B switches at focusin, so the click handler already runs in a foreground pane.
- Non-pointer focus changes (dedupe from the sidebar, drop, menu, close) call `requestWorkspaceFocus({area:"composer"})`. The unavailable markers scope it to the focused pane.

### The drop

- **No drag-channel change.** While `useThreadContextDragGhost()` is non-null, the host mounts one overlay over all panes with `threadContextDropTargetProps()` and `z-10`, above the panes' stacking contexts. `dropThreadContext`'s `elementFromPoint(...).closest(...)` therefore finds the overlay first.
- **Zones** come from the pure `resolveDropZone(pane px rect, point, composer rects)`:
  1. composer rect → context
  2. nearest edge within 25% → split on that side (center instead if the result would be under `MIN_PANE_PX`)
  3. otherwise → center
- **During the move**, the overlay puts `data-thread-context-over` back on the hovered composer, so its existing highlight still shows.
- **On `THREAD_CONTEXT_DROP_EVENT`** (refs only, no point), the overlay uses the last move's hit. Sensors call `onDrop` before `onFinish`, so the overlay is still mounted and the hit is current.
  - Context: re-dispatch the same CustomEvent on that composer form, whose `useThreadContextDrop` listener handles it as today.
  - Otherwise: `dropOnPane`.
- **Multi-select:** an edge drop opens all the threads on that side, in order. A center drop uses the first.
- **Sources:** this works for sidebar and command-palette drags alike. The drag gating (rename, disconnected environment, no operate scope) is unchanged. **Open in split** covers read-only users.

### Resize

- **Dividers** are flat, absolutely positioned 6 px hit areas from `layoutGeometry().dividers` (`role="separator"`, `aria-orientation`, `aria-valuenow`, focusable).
- **One component handles both axes:** pointer capture, plus a full-root shield during the drag so iframes and webviews can't swallow moves.
  - Each rAF computes `resizeSplit(base, splitId, index, deltaPx / splitPx, minFraction)` into host-local preview state. Only wrappers re-render.
  - Pointerup commits once (one persist write). Escape cancels. Arrow keys step ±5% through the same op.
- **Not reused:** `useResizeDrag` is X-only and width-shaped. Patching it for Y is an upstream edit; wrapping it for one axis and writing the other by hand would be two ways to do one thing.

### Containment only while split

`contain: layout` and the edge-variable resets apply only when `leafCount > 1`. With one pane, every fixed element, media query and focus path behaves exactly as upstream. The only difference is two wrapper divs.

- **Every pane wrapper always has `isolation: isolate`.** This holds even with one pane, so ChatView's z-20 to z-50 layers can't rise above the z-10 drop overlay on the very first split. It has no containing-block side effects.
- **Checked that containment can't misplace coordinate-positioned UI:**
  - The selection toolbar (`AssistantSelectionToolbar.tsx:194`) and the composer command menu (`ComposerCommandMenuLayer.tsx:87`) render through `createPortal`, so their positions stay relative to the viewport.
  - The only non-portaled `fixed` elements in ChatView are positioned by variables (`ChatView.tsx:3532`, `PanelLayoutControls.tsx:236`), plus the accepted MCP fullscreen.
  - If a future upstream change adds an unportaled `fixed` element positioned from rects, the fallback is to drop `contain` and write per-pane `--workspace-controls-top/right` inline from geometry.
- **Hydration is synchronous.** Persist storage is `createJSONStorage(() => localStorage)` (`rightPanelStore.ts:1384`), so the store has hydrated before the host's first render. The layout-effect writeback can't overwrite a saved layout, and leaf ids never change under mounted panes. Keep the fork store on synchronous storage.

## Upstream patch list

| #   | File                                               | Exact hook                                                                                                                                                                                                                                         | Why it can't be a new file                                                                                                                                                                                                          |
| --- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | `routes/_chat.tsx`                                 | import + `<ThreadRouteView target={shownTarget} background={modalOpen}/>` becomes `<ThreadSplitView …same props/>`                                                                                                                                 | `_chat` is the only parent that survives route swaps; panes must be its children                                                                                                                                                    |
| P2  | `components/ThreadRouteView.tsx`                   | `standDown = background` prop; `BackgroundThreadContext value={standDown}`; `{standDown ? null : redirect}`; `!standDown` (and dep) in the missing-thread effect. `inert` and `HiddenThreadContext` stay on `background`. About 7 lines in 3 hunks | Unfocused panes need all of its render-state logic (drafts, handoff key, hidden and off-shell gating). A fork copy would drift daily. A wrapper can't override its inner context provider or stop its `<Navigate>`                  |
| P3  | `components/chat/useFocusComposerOnThreadOpen.ts`  | `const background = use(BackgroundThreadContext); const isBackground = useEffectEvent(() => background);` then `                                                                                                                                   |                                                                                                                                                                                                                                     | isBackground()` in the early return. Deps unchanged | `restoreFocusOnThreadEnter` writes module singletons at effect time. Only the caller can decline to call it |
| P4  | `components/chat/usePasteToFocusComposer.ts`       | `use(BackgroundThreadContext)`; `if (!activeThreadId \|\| background) return;` plus dep                                                                                                                                                            | Window-capture listeners run in registration order and write through the handle with no focus. The fork can't get in front of them                                                                                                  |
| P5  | `components/pullRequest/LinkPullRequestDialog.tsx` | `use(BackgroundThreadContext)` in `LinkPullRequestDialogHost`; `background` in its null return                                                                                                                                                     | The host is rendered inside ChatView and reads an unfiltered global atom                                                                                                                                                            |
| P6  | `components/chat/threadFindStore.ts`               | `attachedTimeline` becomes `Map<threadKey, ThreadFindTimeline>`; `timelineFor` and the detach use the map. One hunk, about 8 lines                                                                                                                 | Module-private slot, written by MessagesTimeline's attach                                                                                                                                                                           |
| P7  | `components/Sidebar.tsx`                           | import; wrap `buildThreadActionMenuItems(...)` in `withOpenInSplitItem(…, threadRef)`; one early-return line after the Failure check                                                                                                               | Menu items are assembled inline, with no extension point. Appending in Sidebar avoids also patching `threadActionMenu.logic.ts`'s id union. The early return comes before `threadActionRequiresOperate`, so TS exhaustiveness holds |

- **Not edited:** ChatView.tsx, ChatComposer.tsx, threadContextDrag.ts, workspaceFocus.ts, terminalFocus.ts, PanelLayoutControls.tsx, index.css.
- **Stability:**
  - P3, P4, P5 and P6 sit in small, slow-moving files, and each is upstreamable as a bug fix in its own right. BackgroundThreadContext's doc already promises it, and P6 also helps side chats.
  - P1 and P7 are one-line or two-line hunks.
  - P2 is the largest at about 7 lines.

## What v1 deliberately does not do

- Keyboard pane navigation or close shortcuts. These need the keybinding registry, an upstream edit.
- Dragging a pane by its header. Headers are Electron drag regions; moving works by dragging the thread from the sidebar onto an edge.
- Focusing a top-row pane by clicking its header. Electron drag regions deliver no pointer events, so you click the pane body instead.
- Tabs inside a pane, a pane-count cap, or a layout in the URL.
- Container queries. ChatView's viewport media queries (`ChatView.tsx:753-756`) still decide right-panel inline vs sheet, so narrow panes can feel cramped.
- Auto-closing a pane whose thread was deleted or hidden. The pane shows "not available" and ×.
- Marking every open pane in the sidebar (only the focused one is active), and multi-select **Open in split**.
- Scoping body-focus scroll keys. With focus on `body`, PageUp/PageDown scroll every pane's timeline (`timelineViewport.ts:111-113`). If that annoys, the fix is a one-line P8: `|| scrollNode.closest('[data-workspace-unavailable="true"]')`.
- Persisting draft panes.

## Synthesis decision

Filled in by arena.

## Tradeoffs accepted

- We accept 7 upstream files (2 to 7 lines each) in exchange for zero ChatView hunks. Future upstream additions inside ChatView also become per-pane for free: new fixed UI is contained, new workspace areas are scoped, new `focus()` calls get caught by the guard.
- We accept a user-intent heuristic in the focus guard (1 s pointer window, 300 ms window for Tab/F6 only) in exchange for not gating ChatView's inline window-focus listener. A programmatic focus into a background pane right after a real click in that same pane would be treated as user focus.
- We accept that panes under split are layout-contained: a non-portaled `fixed inset-0` overlay (MCP app fullscreen, `McpAppFrame.tsx:461`) fills its pane, not the window. Arguably this is right for a split.
- We accept that pane-focus navigations use `replace`, so back/forward walks opened threads, not focus hops.
- We accept that panes unmount on non-thread routes (layout kept) instead of adding a second render path to `_chat`.
- We accept duplicating `threadRouteTargetKey` (one line, private upstream) rather than exporting it, which would be a patch.

## Alternatives considered

- **Nested React render (split components containing split components, or react-resizable-panels PanelGroups).** A split re-parents the leaf, which remounts ChatView and xterm, reloads webviews and loses scroll. It also adds a dependency. Rejected; flat keyed leaves keep the same capability with no remounts.
- **A fork `PaneThreadView` beside `ThreadRouteView`** (copy the render-state logic without redirects; no P2). It hides nothing new and creates two ways to render a thread that drift with daily upstream churn. Rejected for a 7-line prop.
- **Gate every stand-down site inside ChatView** (`backgroundThread` at 2248, 2257, 2959, 4244, titlebar, header). This is the obvious shape, but it means 6 to 8 hunks in the hottest file, and every new upstream window listener or fixed control needs another one. Rejected for containment plus leaf-file gates.
- **`inert` on unfocused panes plus a click-to-activate shield.** No focus patches, but paste still writes without focus. Unfocused panes also can't be scrolled, selected or clicked through. Rejected.
- **Focus derived only from the route (route as sole writer).** Simpler state, but navigations that collapse together send a link clicked in pane B into pane A. Rejected; focus is stored, and the route applies once as an event.
- **Layout encoded in the URL search params.** Shareable and back/forward-friendly, but upstream `navigate({to, params})` calls drop unknown search params on every navigation, so it would need patches across navigation helpers. Rejected.
- **HTML5 drag-and-drop with `dataTransfer`.** The sidebar sensor preventDefaults dragstart, so this means replacing it. Rejected; the existing context-drag channel already carries refs and multi-select.

## Open questions and risks

- **Terminal drawer pool.** If a thread's drawer is still hidden in another pane's pool (that pane showed it earlier), opening the thread in a new pane mounts a second xterm for the same terminals, and `focusMountedTarget` may pick the hidden one. Do we accept that for v1, or evict the thread from other panes' pools on drop? Eviction would need an upstream hook.
- Should a pane whose thread is archived, deleted or tag-hidden close itself? That needs a render-state signal out of ThreadRouteView, which grows P2.
- Is the per-pane titlebar control cluster right in narrow panes, or should only top-row panes show it? With CSS alone we could hide it in non-top panes via `[data-workspace-titlebar-controls]`.
- Does `contain: layout` on the focused pane break the inline right-panel slide animation? `WorkspaceTitlebarControls` uses a document-wide `querySelector("[data-preview-panel-mode='inline']")`, which may measure another pane's panel.
- Is the guard's bounce target right when the focused pane's last focus was a terminal? `requestWorkspaceFocus({area:"composer"})` lands on the composer, not the terminal.
- Memory: N live ChatViews each hold streams, timelines and up to 10 hidden drawers. Do we need a soft cap?
- Draft promotion while the draft's pane is unfocused leaves that leaf as a draft target until it's focused again; the redirect is suppressed by `standDown`. Should the store rewrite it via `getPromotedDraftRedirect`?

## Next implementation step

Write `fork/threadSplit/layout.ts` with `layout.test.ts` (asserting `assertLayout` after every op, including move, multi-target edge drops and normalize flattening) before any React code. Then do P1 and P2 to render one pane through `ThreadSplitView` with no behavior change.
