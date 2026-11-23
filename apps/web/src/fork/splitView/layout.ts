import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { DraftId } from "../../composerDraftStore";
import type { ThreadRouteTarget } from "../../threadRoutes";

declare const leafIdBrand: unique symbol;
declare const splitIdBrand: unique symbol;
declare const targetKeyBrand: unique symbol;

/** Monotonic per layout, so sorting by id gives creation order, which is the DOM order of panes. */
export type LeafId = number & { readonly [leafIdBrand]: true };
export type SplitId = number & { readonly [splitIdBrand]: true };
export type TargetKey = string & { readonly [targetKeyBrand]: true };

/** "row" places children side by side, "column" stacks them. */
export type Axis = "row" | "column";
export type Side = "left" | "right" | "top" | "bottom";

export interface LeafNode {
  readonly kind: "leaf";
  readonly id: LeafId;
  readonly target: ThreadRouteTarget;
}

/** Weights are relative, like flex-grow, so there is no "sums to 1" invariant to drift. */
export interface SplitChild {
  readonly weight: number;
  readonly node: PaneNode;
}

export type SplitChildren = readonly [SplitChild, SplitChild, ...SplitChild[]];

export interface SplitNode {
  readonly kind: "split";
  readonly id: SplitId;
  readonly axis: Axis;
  /** No child split shares this axis; `normalize` flattens it. */
  readonly children: SplitChildren;
}

export type PaneNode = LeafNode | SplitNode;

export interface SplitLayout {
  readonly root: PaneNode;
  readonly focusedLeafId: LeafId;
  readonly nextSeq: number;
  /** The route applied last. Routes apply once per change, so a stale route can't undo a focus. */
  readonly lastRouteKey: TargetKey | null;
}

export type PaneDrop = { readonly kind: "center" } | { readonly kind: "edge"; readonly side: Side };

export type DropZone =
  | PaneDrop
  | { readonly kind: "context"; readonly composerIndex: number }
  | { readonly kind: "none" };

/** Fractions of the split root, 0..1. */
export interface FracRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PxRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface LeafGeometry extends FracRect {
  /** The root edges this leaf touches. */
  readonly edges: ReadonlySet<Side>;
}

export interface DividerGeometry {
  readonly splitId: SplitId;
  /** Sits between children[index] and children[index + 1]. */
  readonly index: number;
  readonly axis: Axis;
  readonly splitRect: FracRect;
  /** Boundary position and the bounds of the two children it separates, as split fractions. */
  readonly position: number;
  readonly pairStart: number;
  readonly pairEnd: number;
}

export interface LayoutGeometry {
  readonly leaves: ReadonlyMap<LeafId, LeafGeometry>;
  readonly dividers: readonly DividerGeometry[];
}

/** Each pane holds full thread streams, a right panel and up to 10 pooled terminals. */
export const MAX_PANES = 8;
export const MIN_PANE_PX = { width: 320, height: 220 } as const;
const EDGE_BAND = 0.25;
const ALL_SIDES: ReadonlySet<Side> = new Set(["left", "right", "top", "bottom"]);

export function targetKey(target: ThreadRouteTarget): TargetKey {
  return (
    target.kind === "server" ? `s:${scopedThreadKey(target.threadRef)}` : `d:${target.draftId}`
  ) as TargetKey;
}

function asSplitChildren(children: readonly SplitChild[]): SplitChildren | null {
  return children.length >= 2 ? (children as unknown as SplitChildren) : null;
}

function leavesInTreeOrder(node: PaneNode): LeafNode[] {
  return node.kind === "leaf" ? [node] : node.children.flatMap((c) => leavesInTreeOrder(c.node));
}

export function leavesInCreationOrder(root: PaneNode): readonly LeafNode[] {
  return leavesInTreeOrder(root).toSorted((a, b) => a.id - b.id);
}

function findLeaf(root: PaneNode, id: LeafId): LeafNode | null {
  return leavesInTreeOrder(root).find((l) => l.id === id) ?? null;
}

function findLeafByKey(root: PaneNode, key: TargetKey): LeafNode | null {
  return leavesInTreeOrder(root).find((l) => targetKey(l.target) === key) ?? null;
}

export function focusedTarget(layout: SplitLayout): ThreadRouteTarget {
  // Ops keep focus inside the tree, so the lookup can't miss.
  return findLeaf(layout.root, layout.focusedLeafId)!.target;
}

function parentOf(
  node: PaneNode,
  id: LeafId,
): { readonly parent: SplitNode; readonly index: number } | null {
  if (node.kind === "leaf") return null;
  const index = node.children.findIndex((c) => c.node.kind === "leaf" && c.node.id === id);
  if (index >= 0) return { parent: node, index };
  for (const child of node.children) {
    const hit = parentOf(child.node, id);
    if (hit) return hit;
  }
  return null;
}

function mapChildren(split: SplitNode, map: (node: PaneNode) => PaneNode): SplitNode {
  let changed = false;
  const children = split.children.map((c) => {
    const node = map(c.node);
    if (node === c.node) return c;
    changed = true;
    return { weight: c.weight, node };
  });
  return changed ? { ...split, children: asSplitChildren(children)! } : split;
}

function mapLeaf(node: PaneNode, id: LeafId, map: (leaf: LeafNode) => LeafNode): PaneNode {
  if (node.kind === "leaf") return node.id === id ? map(node) : node;
  return mapChildren(node, (child) => mapLeaf(child, id, map));
}

function mapSplit(node: PaneNode, id: SplitId, map: (split: SplitNode) => SplitNode): PaneNode {
  if (node.kind === "leaf") return node;
  if (node.id === id) return map(node);
  return mapChildren(node, (child) => mapSplit(child, id, map));
}

/** A split left with one child is replaced by that child, which keeps the split's weight. */
function removeLeaves(node: PaneNode, ids: ReadonlySet<LeafId>): PaneNode | null {
  if (node.kind === "leaf") return ids.has(node.id) ? null : node;
  let changed = false;
  const kept: SplitChild[] = [];
  for (const child of node.children) {
    const next = removeLeaves(child.node, ids);
    if (next !== child.node) changed = true;
    if (next !== null)
      kept.push(next === child.node ? child : { weight: child.weight, node: next });
  }
  if (!changed) return node;
  const children = asSplitChildren(kept);
  if (children) return { ...node, children };
  return kept[0]?.node ?? null;
}

/** Flattens child splits that share their parent's axis, so every tree has one canonical form. */
export function normalize(node: PaneNode): PaneNode {
  if (node.kind === "leaf") return node;
  let changed = false;
  const out: SplitChild[] = [];
  for (const child of node.children) {
    const next = normalize(child.node);
    if (next.kind === "split" && next.axis === node.axis) {
      changed = true;
      const total = sumWeights(next.children);
      for (const grand of next.children) {
        out.push({ weight: (grand.weight * child.weight) / total, node: grand.node });
      }
    } else if (next !== child.node) {
      changed = true;
      out.push({ weight: child.weight, node: next });
    } else {
      out.push(child);
    }
  }
  return changed ? { ...node, children: asSplitChildren(out)! } : node;
}

function sumWeights(children: readonly SplitChild[]): number {
  return children.reduce((sum, c) => sum + c.weight, 0);
}

const sideAxis = (side: Side): Axis => (side === "left" || side === "right" ? "row" : "column");
const sideIsBefore = (side: Side) => side === "left" || side === "top";

function insertBeside(
  node: PaneNode,
  leafId: LeafId,
  side: Side,
  nodes: readonly PaneNode[],
  nextSplitId: () => SplitId,
): PaneNode {
  const axis = sideAxis(side);
  const before = sideIsBefore(side);
  if (node.kind === "leaf") {
    if (node.id !== leafId) return node;
    const ordered = before ? [...nodes, node] : [node, ...nodes];
    return {
      kind: "split",
      id: nextSplitId(),
      axis,
      children: asSplitChildren(ordered.map((n) => ({ weight: 1, node: n })))!,
    };
  }
  const index = node.children.findIndex((c) => c.node.kind === "leaf" && c.node.id === leafId);
  const entry = node.children[index];
  if (entry && node.axis === axis) {
    const weight = entry.weight / (nodes.length + 1);
    const self = { weight, node: entry.node };
    const added = nodes.map((n) => ({ weight, node: n }));
    const children = [
      ...node.children.slice(0, index),
      ...(before ? [...added, self] : [self, ...added]),
      ...node.children.slice(index + 1),
    ];
    return { ...node, children: asSplitChildren(children)! };
  }
  return mapChildren(node, (child) => insertBeside(child, leafId, side, nodes, nextSplitId));
}

function sitsBeside(root: PaneNode, leafId: LeafId, side: Side, nodes: readonly LeafNode[]) {
  const hit = parentOf(root, leafId);
  if (!hit || hit.parent.axis !== sideAxis(side)) return false;
  const neighbours = sideIsBefore(side)
    ? hit.parent.children.slice(hit.index - nodes.length, hit.index)
    : hit.parent.children.slice(hit.index + 1, hit.index + 1 + nodes.length);
  return (
    hit.index - (sideIsBefore(side) ? nodes.length : 0) >= 0 &&
    neighbours.length === nodes.length &&
    neighbours.every((c, i) => c.node === nodes[i])
  );
}

/**
 * The route is an input event, applied once per change of route. An open target focuses its pane;
 * any other target replaces the focused pane's thread, exactly like the single view.
 */
export function applyRouteEvent(
  layout: SplitLayout | null,
  target: ThreadRouteTarget,
): SplitLayout {
  const key = targetKey(target);
  if (layout === null) {
    const id = 1 as LeafId;
    return { root: { kind: "leaf", id, target }, focusedLeafId: id, nextSeq: 2, lastRouteKey: key };
  }
  if (layout.lastRouteKey === key) return layout;
  const hit = findLeafByKey(layout.root, key);
  if (hit) return { ...layout, focusedLeafId: hit.id, lastRouteKey: key };
  return {
    ...layout,
    root: mapLeaf(layout.root, layout.focusedLeafId, (leaf) => ({ ...leaf, target })),
    lastRouteKey: key,
  };
}

export function focusLeaf(layout: SplitLayout, leafId: LeafId): SplitLayout {
  if (layout.focusedLeafId === leafId || !findLeaf(layout.root, leafId)) return layout;
  return { ...layout, focusedLeafId: leafId };
}

function dropCenter(layout: SplitLayout, pane: LeafNode, target: ThreadRouteTarget): SplitLayout {
  const hit = findLeafByKey(layout.root, targetKey(target));
  if (hit) return focusLeaf(layout, hit.id);
  return {
    ...layout,
    root: mapLeaf(layout.root, pane.id, (leaf) => ({ ...leaf, target })),
    focusedLeafId: pane.id,
  };
}

/**
 * The one entry point for drops, "Open in split" and moves. Center: the first target replaces the
 * pane's thread, or focuses the pane that already shows it. Edge: each target opens beside the
 * pane on that side, in order; an already open target moves its pane there (same LeafId, so its
 * ChatView stays mounted). New panes beyond MAX_PANES are dropped; with none left, it's a center drop.
 */
export function dropTargets(
  layout: SplitLayout,
  leafId: LeafId,
  drop: PaneDrop,
  targets: readonly ThreadRouteTarget[],
): SplitLayout {
  const pane = findLeaf(layout.root, leafId);
  const keys = new Set<TargetKey>();
  const unique = targets.filter((t) => {
    const key = targetKey(t);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  const first = unique[0];
  if (!pane || !first) return layout;
  if (drop.kind === "center") return dropCenter(layout, pane, first);

  const ownKey = targetKey(pane.target);
  let room = MAX_PANES - leavesInTreeOrder(layout.root).length;
  let seq = layout.nextSeq;
  const nodes: LeafNode[] = [];
  let firstFresh: ThreadRouteTarget | null = null;
  for (const target of unique) {
    const key = targetKey(target);
    if (key === ownKey) continue;
    const open = findLeafByKey(layout.root, key);
    if (open) {
      nodes.push(open);
      continue;
    }
    firstFresh ??= target;
    if (room <= 0) continue;
    room -= 1;
    nodes.push({ kind: "leaf", id: seq++ as LeafId, target });
  }
  const lead = nodes[0];
  if (!lead) return firstFresh ? dropCenter(layout, pane, firstFresh) : focusLeaf(layout, pane.id);
  if (seq === layout.nextSeq && sitsBeside(layout.root, pane.id, drop.side, nodes)) {
    return focusLeaf(layout, lead.id);
  }

  const moved = new Set(nodes.filter((n) => n.id < layout.nextSeq).map((n) => n.id));
  // The pane itself is never moved, so removal can't empty the tree.
  const base = moved.size > 0 ? normalize(removeLeaves(layout.root, moved)!) : layout.root;
  const root = normalize(insertBeside(base, pane.id, drop.side, nodes, () => seq++ as SplitId));
  return { ...layout, root, focusedLeafId: lead.id, nextSeq: seq };
}

function lastLeaf(node: PaneNode): LeafNode {
  return node.kind === "leaf" ? node : lastLeaf(node.children[node.children.length - 1]!.node);
}

function firstLeaf(node: PaneNode): LeafNode {
  return node.kind === "leaf" ? node : firstLeaf(node.children[0].node);
}

/** The last pane can't be closed. Focus on a closed pane moves to its nearest neighbour. */
export function closeLeaf(layout: SplitLayout, leafId: LeafId): SplitLayout {
  const hit = parentOf(layout.root, leafId);
  if (!hit) return layout;
  const { parent, index } = hit;
  const neighbour =
    index > 0 ? lastLeaf(parent.children[index - 1]!.node) : firstLeaf(parent.children[1].node);
  return {
    ...layout,
    root: normalize(removeLeaves(layout.root, new Set([leafId]))!),
    focusedLeafId: layout.focusedLeafId === leafId ? neighbour.id : layout.focusedLeafId,
  };
}

/**
 * Puts the boundary between children[index] and children[index + 1] at `position`, a fraction of
 * the split along its axis. Both children keep at least `minFraction`; their weight sum is kept.
 */
export function resizeSplit(
  layout: SplitLayout,
  splitId: SplitId,
  index: number,
  position: number,
  minFraction: number,
): SplitLayout {
  const root = mapSplit(layout.root, splitId, (split) => {
    const a = split.children[index];
    const b = split.children[index + 1];
    if (!a || !b || index < 0) return split;
    const total = sumWeights(split.children);
    const start = sumWeights(split.children.slice(0, index)) / total;
    const end = start + (a.weight + b.weight) / total;
    if (end - start < minFraction * 2) return split;
    const at = Math.min(Math.max(position, start + minFraction), end - minFraction);
    const nextA = (at - start) * total;
    if (Math.abs(nextA - a.weight) <= total * 1e-9) return split;
    const nextB = a.weight + b.weight - nextA;
    const children = split.children.map((c, i) =>
      i === index
        ? { weight: nextA, node: c.node }
        : i === index + 1
          ? { weight: nextB, node: c.node }
          : c,
    );
    return { ...split, children: asSplitChildren(children)! };
  });
  return root === layout.root ? layout : { ...layout, root };
}

/** Leaf rects with the root edges each touches, and dividers, in one walk. */
export function layoutGeometry(root: PaneNode): LayoutGeometry {
  const leaves = new Map<LeafId, LeafGeometry>();
  const dividers: DividerGeometry[] = [];
  const walk = (node: PaneNode, rect: FracRect, edges: ReadonlySet<Side>) => {
    if (node.kind === "leaf") {
      leaves.set(node.id, { ...rect, edges });
      return;
    }
    const row = node.axis === "row";
    const total = sumWeights(node.children);
    const last = node.children.length - 1;
    let offset = 0;
    node.children.forEach((child, i) => {
      const frac = child.weight / total;
      const childRect = row
        ? { x: rect.x + offset * rect.w, y: rect.y, w: frac * rect.w, h: rect.h }
        : { x: rect.x, y: rect.y + offset * rect.h, w: rect.w, h: frac * rect.h };
      const [lead, trail]: [Side, Side] = row ? ["left", "right"] : ["top", "bottom"];
      const childEdges = new Set(
        [...edges].filter((e) => (e !== lead || i === 0) && (e !== trail || i === last)),
      );
      walk(child.node, childRect, childEdges);
      const next = node.children[i + 1];
      if (next) {
        dividers.push({
          splitId: node.id,
          index: i,
          axis: node.axis,
          splitRect: rect,
          position: offset + frac,
          pairStart: offset,
          pairEnd: offset + frac + next.weight / total,
        });
      }
      offset += frac;
    });
  };
  walk(root, { x: 0, y: 0, w: 1, h: 1 }, ALL_SIDES);
  return { leaves, dividers };
}

const contains = (rect: PxRect, point: { readonly x: number; readonly y: number }) =>
  point.x >= rect.left &&
  point.x <= rect.left + rect.width &&
  point.y >= rect.top &&
  point.y <= rect.top + rect.height;

/**
 * Over a composer: add as context, as today. Within 25% of an edge: split on that side, unless
 * splitting is off (pane cap) or a half would fall under MIN_PANE_PX. Elsewhere: center.
 */
export function resolveDropZone(input: {
  readonly pane: PxRect;
  readonly point: { readonly x: number; readonly y: number };
  readonly composers: readonly PxRect[];
  readonly canSplit: boolean;
}): DropZone {
  const { pane, point } = input;
  if (!contains(pane, point)) return { kind: "none" };
  const composerIndex = input.composers.findIndex((rect) => contains(rect, point));
  if (composerIndex >= 0) return { kind: "context", composerIndex };
  const fx = (point.x - pane.left) / pane.width;
  const fy = (point.y - pane.top) / pane.height;
  const [side, distance] = (
    [
      ["left", fx],
      ["right", 1 - fx],
      ["top", fy],
      ["bottom", 1 - fy],
    ] as const
  ).reduce((best, next) => (next[1] < best[1] ? next : best));
  const fits =
    sideAxis(side) === "row"
      ? pane.width / 2 >= MIN_PANE_PX.width
      : pane.height / 2 >= MIN_PANE_PX.height;
  return input.canSplit && distance < EDGE_BAND && fits
    ? { kind: "edge", side }
    : { kind: "center" };
}

export function preferredSplitSide(pane: PxRect): "right" | "bottom" {
  return pane.width >= pane.height * 1.2 ? "right" : "bottom";
}

/** Drafts are not persisted: their session may be gone after a reload. */
export function withoutDraftLeaves(layout: SplitLayout): SplitLayout | null {
  const drafts = new Set(
    leavesInTreeOrder(layout.root)
      .filter((l) => l.target.kind === "draft")
      .map((l) => l.id),
  );
  if (drafts.size === 0) return layout;
  const remaining = removeLeaves(layout.root, drafts);
  if (remaining === null) return null;
  const root = normalize(remaining);
  const focusedLeafId = drafts.has(layout.focusedLeafId)
    ? leavesInCreationOrder(root)[0]!.id
    : layout.focusedLeafId;
  return { ...layout, root, focusedLeafId };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

function parseTarget(raw: unknown): ThreadRouteTarget | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "server" && isRecord(raw.threadRef)) {
    const { environmentId, threadId } = raw.threadRef;
    if (!isNonEmptyString(environmentId) || !isNonEmptyString(threadId)) return null;
    return {
      kind: "server",
      threadRef: scopeThreadRef(environmentId as EnvironmentId, threadId as ThreadId),
    };
  }
  if (raw.kind === "draft" && isNonEmptyString(raw.draftId)) {
    return { kind: "draft", draftId: raw.draftId as DraftId };
  }
  return null;
}

/** Load boundary: anything off in shape or invariants gives null, which means a single pane. */
export function parseSplitLayout(raw: unknown): SplitLayout | null {
  if (!isRecord(raw)) return null;
  const ids = new Set<number>();
  const leafIds = new Set<number>();
  const keys = new Set<TargetKey>();
  const parseNode = (value: unknown, parentAxis: Axis | null): PaneNode | null => {
    if (!isRecord(value) || !isId(value.id) || ids.has(value.id)) return null;
    ids.add(value.id);
    if (value.kind === "leaf") {
      const target = parseTarget(value.target);
      if (target === null || keys.has(targetKey(target))) return null;
      keys.add(targetKey(target));
      leafIds.add(value.id);
      return { kind: "leaf", id: value.id as LeafId, target };
    }
    const axis = value.axis;
    if (value.kind !== "split" || (axis !== "row" && axis !== "column") || axis === parentAxis) {
      return null;
    }
    if (!Array.isArray(value.children)) return null;
    const children: SplitChild[] = [];
    for (const child of value.children as unknown[]) {
      if (!isRecord(child)) return null;
      const weight = child.weight;
      if (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0) return null;
      const node = parseNode(child.node, axis);
      if (node === null) return null;
      children.push({ weight, node });
    }
    const tuple = asSplitChildren(children);
    return tuple ? { kind: "split", id: value.id as SplitId, axis, children: tuple } : null;
  };
  const root = parseNode(raw.root, null);
  if (root === null) return null;
  const { nextSeq, focusedLeafId } = raw;
  if (!isId(nextSeq) || [...ids].some((id) => id >= nextSeq)) return null;
  if (!isId(focusedLeafId) || !leafIds.has(focusedLeafId)) return null;
  return { root, focusedLeafId: focusedLeafId as LeafId, nextSeq, lastRouteKey: null };
}
