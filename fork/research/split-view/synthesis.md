# Split view: synthesized design (arena result)

User goal: drag a thread from any project in the sidebar onto the chat area to open it as a split pane, so several threads run side by side; split either axis, nest freely, resize by dragging.

Base: candidate-2 ("contained panes", `candidate-2/design.md` + `sketch.ts`). Read it in full; it is the contract except where this file overrides it.

Cross-judge: skipped. Every entry in the configured `arena cross-judge pool` is a Claude model, the parent's family.

Convergence: both candidates independently chose flat keyed panes in creation order, `ThreadRouteView` per leaf with a `standDown` prop, route = focused pane with focus stored and route applied once as an event, `BackgroundThreadContext` as the stand-down switch, `data-workspace-unavailable` + `contain: layout` + CSS-variable resets + `.drag-region` reset as zero-edit levers, a topmost overlay on the existing `threadContextDrag` channel, one divider component for both axes with a single store write per gesture, zustand `persist` on synchronous localStorage parsed at the boundary, and an "Open in split" context menu item. That shape is settled.

## Why candidate-2 is the base

- N-ary weighted tree with `normalize` (flattens same-axis children): three equal columns and VS Code-like edge drops. Binary ratios give 50/25/25.
- Drop overlay covers the whole pane set; a pure `resolveDropZone(paneRect, point, composerRects)` decides context vs edge vs center and re-dispatches context drops to the composer form. Candidate-1 measured the composer edge once, which breaks when the composer grows.
- Unfocused panes get their own composer ref (their right panels insert into their own composer), not `null`.
- Multi-select edge drops open every dragged thread on that side.
- Fewer upstream files.

## Grafts from candidate-1

1. **Merge guard.** Add `upstreamContract.test.ts` (candidate-1 design "Upstream edits" section): reads source with `node:fs` like `apps/web/src/reactCompilerCoverage.test.ts`, whitespace-tolerant regexes, and fails if any reused upstream fact (threadContextDrag exports and attributes, `threadContextDropTargetProps`, `data-workspace-unavailable` in workspaceFocus.ts, the four `--workspace-*` CSS variables and `.drag-region` in index.css, `data-slot="sidebar-inset"`, `rightPanelHostRef`/side-chat host lookup) or any patch marker disappears.
2. **Deterministic window-focus gate instead of the time-based focus guard.** Drop candidate-2's 1 s / 300 ms focus guard. Patch ChatView's inline window-focus refocus effect (about line 2257): `embedded ||` becomes `embedded || backgroundThread ||`, plus the dep. 2 lines; `backgroundThread` is already in scope. Rationale: a heuristic that misfires silently is worse than a 2-line hunk the contract test watches.
3. **Panes survive non-thread routes.** While the stored layout has more than one leaf, `_chat` keeps the host mounted on routes with no shown thread (`/`, `/issues`, `/pull-requests`) and the focused cell renders `<Outlet/>` instead of its ThreadRouteView. Under Settings/Usage with a null route the focused cell renders nothing (the modal Outlet already renders). Single pane keeps today's exact fallback.
4. **Pane cap.** `MAX_PANES = 8`; an edge drop at the cap falls back to center. Each pane holds full streams, a right panel and up to 10 pooled terminals.
5. **Find gate instead of the store map.** Gate `useThreadFindPositionReader.ts` attach on `!BackgroundThreadContext` (focused pane re-attaches) instead of turning `threadFindStore`'s slot into a map.
6. **Timeline scroll keys.** Patch `timelineViewport.ts:113` so body scroll keys skip panes marked `[data-workspace-unavailable="true"]` (reuse the existing marker, no new one).
7. **Empty-pane placeholder** via `main:empty + [data-split-placeholder]` fading in after 1 s, with Close.

## Rejected from both

- Center drop as no-op: center replaces (both candidates); revisit only on user feedback.
- Layout in the URL, nested React split tree, inert unfocused panes, a fork copy of ThreadRouteView (both rejected these).

## Final upstream patch list (each a fork/PATCHES.md row)

| ID  | File                                                            | Hook                                                                                                                           |
| --- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| S1  | `apps/web/src/routes/_chat.tsx`                                 | Render `<ThreadSplitView target background outlet>` instead of `<ThreadRouteView>`; keep it mounted while split on null routes |
| S2  | `apps/web/src/components/ThreadRouteView.tsx`                   | `standDown` prop: BackgroundThreadContext value, suppress `<Navigate>` redirects and `navigate("/")`                           |
| S3  | `apps/web/src/components/ChatView.tsx`                          | window-focus refocus effect gated on `backgroundThread` (2 lines)                                                              |
| S4  | `apps/web/src/components/chat/useFocusComposerOnThreadOpen.ts`  | skip when background                                                                                                           |
| S5  | `apps/web/src/components/chat/usePasteToFocusComposer.ts`       | skip when background                                                                                                           |
| S6  | `apps/web/src/components/pullRequest/LinkPullRequestDialog.tsx` | host returns null when background                                                                                              |
| S7  | `apps/web/src/components/chat/useThreadFindPositionReader.ts`   | attach only when not background                                                                                                |
| S8  | `apps/web/src/components/chat/timelineViewport.ts`              | body scroll keys skip `[data-workspace-unavailable="true"]` panes                                                              |
| S9  | `apps/web/src/components/Sidebar.tsx`                           | "Open in split" via `withOpenInSplitItem` wrapper + one early-return line                                                      |

## Where fork code lives

`apps/web/src/fork/splitView/` (inside the web package so Vite bundles it and `~/` imports work; a new directory upstream never touches). Files: `layout.ts` (+ `layout.test.ts`), `splitViewStore.ts`, `ThreadSplitView.tsx`, `SplitDivider.tsx`, `SplitDropOverlay.tsx`, `openInSplit.ts`, `splitView.css` (or styles via a `<style>`/class approach that passes lint), `upstreamContract.test.ts`.

## Accepted v1 limits

Viewport media queries (not pane width) choose right-panel inline vs sheet; only the focused thread is highlighted in the sidebar; no keyboard pane shortcuts; no header drag to move panes (move by dragging the thread onto an edge); MCP fullscreen fills its pane; terminal drawer pool may mount a second xterm for a thread pooled hidden in another pane (unverified; check during verification); draft panes are not persisted.
