import { useGT } from "gt-react";
import { type RefObject, useEffect, useRef, useState } from "react";

import { MIN_PANE_PX, resizeSplit, type DividerGeometry, type SplitLayout } from "./layout";

const KEY_STEP = 0.05;

interface Drag {
  readonly pointerId: number;
  readonly startClient: number;
  readonly startPosition: number;
  readonly splitPx: number;
  latest: SplitLayout;
  frame: number | null;
}

export function SplitDivider({
  divider,
  layout,
  rootRef,
  onPreview,
  onCommit,
}: {
  divider: DividerGeometry;
  layout: SplitLayout;
  rootRef: RefObject<HTMLDivElement | null>;
  onPreview: (next: SplitLayout | null) => void;
  onCommit: (next: SplitLayout) => void;
}) {
  const gt = useGT();
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const row = divider.axis === "row";
  const { splitRect } = divider;

  const minFraction = (splitPx: number) =>
    Math.min(
      (row ? MIN_PANE_PX.width : MIN_PANE_PX.height) / splitPx,
      (divider.pairEnd - divider.pairStart) / 2,
    );
  const resizeTo = (position: number, splitPx: number) =>
    resizeSplit(layout, divider.splitId, divider.index, position, minFraction(splitPx));
  const splitPxNow = () => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return row ? splitRect.w * rect.width : splitRect.h * rect.height;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a divider that unmounts mid-drag must clear the parent's preview, which outlives it
  useEffect(
    () => () => {
      const active = drag.current;
      if (!active) return;
      if (active.frame !== null) cancelAnimationFrame(active.frame);
      onPreview(null);
    },
    [onPreview],
  );
  const endDrag = (commit: boolean) => {
    const active = drag.current;
    if (!active) return;
    if (active.frame !== null) cancelAnimationFrame(active.frame);
    drag.current = null;
    setDragging(false);
    onPreview(null);
    if (commit && active.latest !== layout) onCommit(active.latest);
  };

  const at = row
    ? {
        left: `${(splitRect.x + divider.position * splitRect.w) * 100}%`,
        top: `${splitRect.y * 100}%`,
        height: `${splitRect.h * 100}%`,
      }
    : {
        top: `${(splitRect.y + divider.position * splitRect.h) * 100}%`,
        left: `${splitRect.x * 100}%`,
        width: `${splitRect.w * 100}%`,
      };

  return (
    <>
      <div
        role="separator"
        tabIndex={0}
        aria-label={gt("Resize panes")}
        aria-orientation={row ? "vertical" : "horizontal"}
        aria-valuemin={Math.round(divider.pairStart * 100)}
        aria-valuemax={Math.round(divider.pairEnd * 100)}
        aria-valuenow={Math.round(divider.position * 100)}
        data-split-divider=""
        className={
          row
            ? "group absolute z-20 flex w-1.5 -translate-x-1/2 cursor-col-resize touch-none justify-center outline-none select-none [-webkit-app-region:no-drag]"
            : "group absolute z-20 flex h-1.5 -translate-y-1/2 cursor-row-resize touch-none flex-col justify-center outline-none select-none [-webkit-app-region:no-drag]"
        }
        style={at}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const splitPx = splitPxNow();
          if (splitPx <= 0) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          event.currentTarget.focus();
          drag.current = {
            pointerId: event.pointerId,
            startClient: row ? event.clientX : event.clientY,
            startPosition: divider.position,
            splitPx,
            latest: layout,
            frame: null,
          };
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const active = drag.current;
          if (!active || active.pointerId !== event.pointerId) return;
          const client = row ? event.clientX : event.clientY;
          active.latest = resizeTo(
            active.startPosition + (client - active.startClient) / active.splitPx,
            active.splitPx,
          );
          if (active.frame !== null) return;
          active.frame = requestAnimationFrame(() => {
            active.frame = null;
            if (drag.current === active) onPreview(active.latest);
          });
        }}
        onPointerUp={() => endDrag(true)}
        onLostPointerCapture={() => endDrag(true)}
        onDoubleClick={() => {
          const next = resizeSplit(
            layout,
            divider.splitId,
            divider.index,
            (divider.pairStart + divider.pairEnd) / 2,
            0,
          );
          if (next !== layout) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && drag.current) {
            event.preventDefault();
            endDrag(false);
            return;
          }
          const step =
            event.key === (row ? "ArrowLeft" : "ArrowUp")
              ? -KEY_STEP
              : event.key === (row ? "ArrowRight" : "ArrowDown")
                ? KEY_STEP
                : 0;
          if (step === 0 || drag.current) return;
          event.preventDefault();
          const next = resizeTo(divider.position + step, splitPxNow() || 1);
          if (next !== layout) onCommit(next);
        }}
      >
        <span
          aria-hidden
          className={
            row
              ? "pointer-events-none h-full w-px bg-border transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary/60 group-active:bg-primary/60"
              : "pointer-events-none h-px w-full bg-border transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary/60 group-active:bg-primary/60"
          }
        />
      </div>
      {dragging ? (
        // Iframes and webviews in panes would swallow pointer moves without this shield.
        <div
          aria-hidden
          className={`absolute inset-0 z-30 ${row ? "cursor-col-resize" : "cursor-row-resize"}`}
        />
      ) : null}
    </>
  );
}
