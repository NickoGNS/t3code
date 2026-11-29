import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";

import { ThreadRouteView } from "../../components/ThreadRouteView";
import type { ChatComposerHandle } from "../../components/chat/ChatComposer";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { ComposerHandleContext, useComposerHandleContext } from "../../composerHandleContext";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  MAX_PANES,
  applyRouteEvent,
  layoutGeometry,
  leavesInCreationOrder,
  type LeafGeometry,
  type LeafId,
  type LeafNode,
  type SplitLayout,
} from "./layout";
import { SplitDivider } from "./SplitDivider";
import { SplitDropOverlay } from "./SplitDropOverlay";
import { closePane, commitLayout, focusPaneByUser, useSplitViewStore } from "./splitViewStore";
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
    if (layout === null || layout === stored) return;
    commitLayout(layout);
    if (stored !== null && layout.focusedLeafId !== stored.focusedLeafId) {
      requestWorkspaceFocus({ area: "composer" });
    }
  }, [layout, stored]);
  // Focus moves on pointerup, not pointerdown: marking the old pane unavailable mid-press would
  // let workspace focus recovery pull the caret into the new pane and end a text selection.
  const pressedLeaf = useRef<LeafId | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<SplitLayout | null>(null);
  if (layout === null) return null;
  const shown = preview ?? layout;
  const leaves = leavesInCreationOrder(shown.root);
  const split = leaves.length > 1;
  const geometry = layoutGeometry(shown.root);
  return (
    <div
      ref={rootRef}
      data-split-root=""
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
              const press = new AbortController();
              const clear = () => {
                pressedLeaf.current = null;
                press.abort();
              };
              window.addEventListener("pointerup", clear, { signal: press.signal });
              window.addEventListener("pointercancel", clear, { signal: press.signal });
            }}
            onPointerUp={() => {
              if (pressedLeaf.current === leaf.id) focusPaneByUser(router, leaf.id);
              pressedLeaf.current = null;
            }}
            // Text fields match :focus-visible however they got focus, so a press in flight is left to pointerup.
            onKeyboardFocus={() => {
              if (pressedLeaf.current === null) focusPaneByUser(router, leaf.id);
            }}
            onClose={() => closePane(router, leaf.id)}
          />
        );
      })}
      {split && !background
        ? geometry.dividers.map((divider) => (
            <SplitDivider
              key={`${divider.splitId}:${divider.index}`}
              divider={divider}
              layout={layout}
              rootRef={rootRef}
              onPreview={setPreview}
              onCommit={commitLayout}
            />
          ))
        : null}
      {background ? null : (
        <SplitDropOverlay rootRef={rootRef} canSplit={leaves.length < MAX_PANES} />
      )}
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
  const ownComposerRef = useRef<ChatComposerHandle | null>(null);
  return (
    <div
      data-split-pane={leaf.id}
      data-workspace-unavailable={split && !focused ? "true" : undefined}
      className={cn(
        "absolute isolate flex",
        // While split, each pane is the containing block of ChatView's fixed titlebar controls. The
        // window chrome (sidebar trigger left, window controls right, drag region) sits at the top.
        split && "[contain:layout]",
        split &&
          !rect.edges.has("top") &&
          "[--workspace-controls-top:0px] [&_.drag-region]:[-webkit-app-region:initial]",
        split &&
          !(rect.edges.has("top") && rect.edges.has("right")) &&
          "[--workspace-controls-right:0.75rem] [--workspace-native-controls-inset:0px]",
        split &&
          !(rect.edges.has("top") && rect.edges.has("left")) &&
          "[--workspace-titlebar-content-left:0px]",
      )}
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`,
      }}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element && event.target.closest("[data-split-close]"))) {
          onPointerDown();
        }
      }}
      onPointerUpCapture={onPointerUp}
      onFocus={(event) => {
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
            <Button variant="outline" size="sm" data-split-close="" onClick={onClose}>
              {gt("Close pane")}
            </Button>
          </div>
          <div className="absolute top-[var(--workspace-topbar-height)] right-3 z-40 mt-1">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={gt("Close pane")}
              data-split-close=""
              onClick={onClose}
            >
              <XIcon />
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}
