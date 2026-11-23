import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ContextMenuItem, LocalApi, ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { m } from "../../i18n/messages";
import { buildThreadRouteParams } from "../../threadRoutes";
import { focusedTarget, leavesInCreationOrder, preferredSplitSide, targetKey } from "./layout";
import { dropOnPane, isOpenAsSideChat, useSplitViewStore } from "./splitViewStore";

export const OPEN_IN_SPLIT_MENU_ID = "fork:open-in-split";

/** `api.contextMenu.show` with "Open in split" first. Read-only users get it too. */
export function showWithOpenInSplit(api: LocalApi, threadRef: ScopedThreadRef) {
  return <T extends string>(
    items: readonly ContextMenuItem<T>[],
    position?: { x: number; y: number },
    source?: Parameters<LocalApi["contextMenu"]["show"]>[2],
  ) => {
    const layout = useSplitViewStore.getState().layout;
    const focused = layout && focusedTarget(layout);
    const item: ContextMenuItem<typeof OPEN_IN_SPLIT_MENU_ID> = {
      id: OPEN_IN_SPLIT_MENU_ID,
      label: m(msg("Open in split")),
      disabled:
        isOpenAsSideChat(threadRef) ||
        (focused?.kind === "server" &&
          scopedThreadKey(focused.threadRef) === scopedThreadKey(threadRef)),
    };
    return api.contextMenu.show<T | typeof OPEN_IN_SPLIT_MENU_ID>(
      [item, ...items],
      position,
      source,
    );
  };
}

/**
 * Splits the focused pane toward its longer side with the thread, or focuses the pane already
 * showing it. With no pane on screen, it opens the thread the usual way.
 */
export function openThreadInSplit(router: AnyRouter, threadRef: ScopedThreadRef): void {
  const layout = useSplitViewStore.getState().layout;
  const pane =
    layout &&
    document.querySelector(`[data-split-root] > [data-split-pane="${layout.focusedLeafId}"]`);
  if (!layout || !pane) {
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
    return;
  }
  const rect = pane.getBoundingClientRect();
  const side = preferredSplitSide({
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  });
  const key = targetKey({ kind: "server", threadRef });
  const open = leavesInCreationOrder(layout.root).some((leaf) => targetKey(leaf.target) === key);
  // A center drop of an open thread focuses its pane instead of moving it.
  dropOnPane(router, layout.focusedLeafId, open ? { kind: "center" } : { kind: "edge", side }, [
    threadRef,
  ]);
}
