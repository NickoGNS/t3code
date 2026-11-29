import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ContextMenuItem, LocalApi, ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import type { DraftId } from "../../composerDraftStore";
import { m } from "../../i18n/messages";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  focusedTarget,
  leavesInCreationOrder,
  preferredSplitSide,
  splitFits,
  targetKey,
} from "./layout";
import {
  draftDropRef,
  dropOnPane,
  isOpenAsSideChat,
  navigateTo,
  useSplitViewStore,
} from "./splitViewStore";

export const OPEN_IN_SPLIT_MENU_ID = "fork:open-in-split";

function showWithOpenInSplitItem(
  api: LocalApi,
  isDisabled: (focused: ThreadRouteTarget | null) => boolean,
) {
  return <T extends string>(
    items: readonly ContextMenuItem<T>[],
    position?: { x: number; y: number },
    source?: Parameters<LocalApi["contextMenu"]["show"]>[2],
  ) => {
    const layout = useSplitViewStore.getState().layout;
    const item: ContextMenuItem<typeof OPEN_IN_SPLIT_MENU_ID> = {
      id: OPEN_IN_SPLIT_MENU_ID,
      label: m(msg("Open in split")),
      disabled: isDisabled(layout && focusedTarget(layout)),
    };
    return api.contextMenu.show<T | typeof OPEN_IN_SPLIT_MENU_ID>(
      [item, ...items],
      position,
      source,
    );
  };
}

export function showWithOpenInSplit(api: LocalApi, threadRef: ScopedThreadRef) {
  return showWithOpenInSplitItem(
    api,
    (focused) =>
      isOpenAsSideChat(threadRef) ||
      (focused?.kind === "server" &&
        scopedThreadKey(focused.threadRef) === scopedThreadKey(threadRef)),
  );
}

export function showDraftWithOpenInSplit(api: LocalApi, draftId: DraftId) {
  return showWithOpenInSplitItem(
    api,
    (focused) => focused?.kind === "draft" && focused.draftId === draftId,
  );
}

function openTargetInSplit(router: AnyRouter, target: ThreadRouteTarget): void {
  const layout = useSplitViewStore.getState().layout;
  const pane =
    layout &&
    document.querySelector(`[data-split-root] > [data-split-pane="${layout.focusedLeafId}"]`);
  const ref = target.kind === "server" ? target.threadRef : draftDropRef(target.draftId);
  if (!layout || !pane || ref === null) {
    navigateTo(router, target, false);
    return;
  }
  const { left, top, width, height } = pane.getBoundingClientRect();
  const paneRect = { left, top, width, height };
  const side = preferredSplitSide(paneRect);
  const key = targetKey(target);
  const open = leavesInCreationOrder(layout.root).some((leaf) => targetKey(leaf.target) === key);
  dropOnPane(
    router,
    layout.focusedLeafId,
    open || !splitFits(paneRect, side) ? { kind: "center" } : { kind: "edge", side },
    [ref],
  );
}

export function openThreadInSplit(router: AnyRouter, threadRef: ScopedThreadRef): void {
  openTargetInSplit(router, { kind: "server", threadRef });
}

export function openDraftInSplit(router: AnyRouter, draftId: DraftId): void {
  openTargetInSplit(router, { kind: "draft", draftId });
}
