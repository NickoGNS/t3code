import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import {
  applyRouteEvent,
  dropTargets,
  layoutGeometry,
  resizeSplit,
  type SplitLayout,
  type SplitNode,
} from "./layout";
import { SplitDivider } from "./SplitDivider";

const server = (id: string) =>
  ({
    kind: "server",
    threadRef: scopeThreadRef("env" as EnvironmentId, id as ThreadId),
  }) as const;

function twoColumns(): SplitLayout {
  const single = applyRouteEvent(null, server("A"));
  return dropTargets(single, single.focusedLeafId, { kind: "edge", side: "right" }, [server("B")]);
}

const boundary = (layout: SplitLayout) => layoutGeometry(layout.root).dividers[0]!.position;

async function renderDivider(layout: SplitLayout) {
  const onPreview = vi.fn<(next: SplitLayout | null) => void>();
  const onCommit = vi.fn<(next: SplitLayout) => void>();
  const rootRef: { current: HTMLDivElement | null } = { current: null };
  const screen = await render(
    <div ref={rootRef} style={{ position: "relative", width: 1000, height: 600 }}>
      <SplitDivider
        divider={layoutGeometry(layout.root).dividers[0]!}
        layout={layout}
        rootRef={rootRef}
        onPreview={onPreview}
        onCommit={onCommit}
      />
    </div>,
  );
  return { screen, onPreview, onCommit, separator: page.getByRole("separator") };
}

const pointer = (type: string, x: number) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    isPrimary: true,
    button: 0,
    buttons: type === "pointerup" ? 0 : 1,
    clientX: x,
    clientY: 300,
  });

describe("SplitDivider", () => {
  it("previews a drag and commits it once on release", async () => {
    const layout = twoColumns();
    const { screen, onPreview, onCommit, separator } = await renderDivider(layout);
    await using _screen = screen;
    const element = separator.element();
    const start = element.getBoundingClientRect().left + 3;
    await act(() => {
      element.dispatchEvent(pointer("pointerdown", start));
      element.dispatchEvent(pointer("pointermove", start + 100));
    });
    await vi.waitFor(() => expect(onPreview).toHaveBeenCalled());
    expect(onCommit, "no store write while dragging").not.toHaveBeenCalled();
    await act(() => element.dispatchEvent(pointer("pointerup", start + 100)));
    expect(onCommit).toHaveBeenCalledOnce();
    expect(boundary(onCommit.mock.calls[0]![0])).toBeCloseTo(0.6);
    expect(onPreview, "the preview clears on release").toHaveBeenLastCalledWith(null);
  });

  it("cancels a drag on Escape", async () => {
    const { screen, onPreview, onCommit, separator } = await renderDivider(twoColumns());
    await using _screen = screen;
    const element = separator.element();
    const start = element.getBoundingClientRect().left + 3;
    await act(() => {
      element.dispatchEvent(pointer("pointerdown", start));
      element.dispatchEvent(pointer("pointermove", start + 150));
    });
    await userEvent.keyboard("{Escape}");
    await act(() => element.dispatchEvent(pointer("pointerup", start + 150)));
    expect(onCommit).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith(null);
  });

  it("steps with arrow keys", async () => {
    const { screen, onCommit, separator } = await renderDivider(twoColumns());
    await using _screen = screen;
    await expect.element(separator).toHaveAttribute("aria-valuenow", "50");
    await userEvent.click(separator);
    await userEvent.keyboard("{ArrowRight}");
    expect(boundary(onCommit.mock.calls[0]![0])).toBeCloseTo(0.55);
  });

  it("resets to equal on double-click", async () => {
    const layout = twoColumns();
    const skewed = resizeSplit(layout, (layout.root as SplitNode).id, 0, 0.66, 0.1);
    const { screen, onCommit, separator } = await renderDivider(skewed);
    await using _screen = screen;
    await userEvent.dblClick(separator);
    expect(boundary(onCommit.mock.calls[0]![0])).toBeCloseTo(0.5);
  });
});
