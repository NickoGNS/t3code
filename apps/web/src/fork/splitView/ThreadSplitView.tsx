import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";

import { ThreadRouteView } from "../../components/ThreadRouteView";
import type { ChatComposerHandle } from "../../components/chat/ChatComposer";
import { Button } from "../../components/ui/button";
import { ComposerHandleContext, useComposerHandleContext } from "../../composerHandleContext";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  applyRouteEvent,
  layoutGeometry,
  leavesInCreationOrder,
  type LeafGeometry,
  type LeafId,
  type LeafNode,
} from "./layout";
import { closePane, commitRouteLayout, focusPaneByUser, useSplitViewStore } from "./splitViewStore";
import "./splitView.css";

/**
 * Renders every pane as a flat, keyed child in creation order, positioned by percentages, so a
 * split, move, close or resize never re-parents a pane and its ChatView stays mounted.
 */
export function ThreadSplitView({
  target,
  background,
  outlet,
}: {
  /** Null only while split, on a route without a thread: the focused pane shows `outlet`. */
  target: ThreadRouteTarget | null;
  background: boolean;
  outlet: ReactNode;
}) {
  const router = useRouter();
  const stored = useSplitViewStore((state) => state.layout);
  const layout = target === null ? stored : applyRouteEvent(stored, target);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the route-applied layout back to the persisted store before any input acts on the stale copy
  useLayoutEffect(() => {
    if (layout !== null && layout !== stored) commitRouteLayout(layout);
  }, [layout, stored]);
  // Focus moves on pointerup, not pointerdown: marking the old pane unavailable mid-press would
  // let workspace focus recovery pull the caret into the new pane and end a text selection.
  const pressedLeaf = useRef<LeafId | null>(null);
  if (layout === null) return null;
  const leaves = leavesInCreationOrder(layout.root);
  const split = leaves.length > 1;
  const geometry = layoutGeometry(layout.root);
  return (
    <div
      data-split-root=""
      data-split={split ? "" : undefined}
      className="relative flex h-svh w-full min-w-0 flex-1 md:h-dvh"
    >
      {leaves.map((leaf) => {
        const focused = leaf.id === layout.focusedLeafId;
        return (
          <SplitPane
            key={leaf.id}
            leaf={leaf}
            rect={geometry.leaves.get(leaf.id)!}
            focused={focused}
            split={split}
            background={background}
            outlet={target === null && focused ? outlet : undefined}
            onPointerDown={() => {
              pressedLeaf.current = leaf.id;
            }}
            onPointerUp={() => {
              if (pressedLeaf.current === leaf.id) focusPaneByUser(router, leaf.id);
              pressedLeaf.current = null;
            }}
            onKeyboardFocus={() => focusPaneByUser(router, leaf.id)}
            onClose={() => closePane(router, leaf.id)}
          />
        );
      })}
    </div>
  );
}

function SplitPane({
  leaf,
  rect,
  focused,
  split,
  background,
  outlet,
  onPointerDown,
  onPointerUp,
  onKeyboardFocus,
  onClose,
}: {
  leaf: LeafNode;
  rect: LeafGeometry;
  focused: boolean;
  split: boolean;
  background: boolean;
  outlet: ReactNode;
  onPointerDown: () => void;
  onPointerUp: () => void;
  onKeyboardFocus: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const sharedComposerRef = useComposerHandleContext();
  // A peer pane's right panel still inserts into its own composer, so it gets its own handle.
  const ownComposerRef = useRef<ChatComposerHandle | null>(null);
  return (
    <div
      data-split-pane={leaf.id}
      data-edge-top={rect.edges.has("top") ? "" : undefined}
      data-edge-left={rect.edges.has("left") ? "" : undefined}
      data-edge-right={rect.edges.has("right") ? "" : undefined}
      data-workspace-unavailable={split && !focused ? "true" : undefined}
      className="absolute isolate flex"
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`,
      }}
      onPointerDownCapture={onPointerDown}
      onPointerUpCapture={onPointerUp}
      onFocus={(event) => {
        // Only keyboard moves switch panes on focus, so a programmatic focus never does.
        if (event.target instanceof Element && event.target.matches(":focus-visible")) {
          onKeyboardFocus();
        }
      }}
    >
      <ComposerHandleContext value={focused ? sharedComposerRef : ownComposerRef}>
        {outlet === undefined ? (
          <ThreadRouteView
            target={leaf.target}
            background={background}
            standDown={background || !focused}
          />
        ) : background ? null : (
          outlet
        )}
      </ComposerHandleContext>
      {split ? (
        <>
          <div data-split-placeholder="">
            <span className="text-muted-foreground text-sm">{gt("Thread unavailable")}</span>
            <Button variant="outline" size="sm" onClick={onClose}>
              {gt("Close pane")}
            </Button>
          </div>
          <div className="absolute top-[var(--workspace-topbar-height)] right-3 z-40 mt-1">
            <Button variant="ghost" size="icon-xs" aria-label={gt("Close pane")} onClick={onClose}>
              <XIcon />
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
