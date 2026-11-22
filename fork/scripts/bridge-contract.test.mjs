import assert from "node:assert/strict";
import test from "node:test";
import { compare, extract } from "./bridge-contract.mjs";

const compact = `export interface DesktopBridge {
  /** doc with { braces; and semicolons } */
  open: (url: string, opts?: { a: number; b: string }) => Promise<boolean>;
  group: { run: () => void };
  preview: DesktopPreviewBridge;
  counts: () => Promise<Record<string, number>>, map: Map<string, number>;
}
export interface DesktopPreviewBridge { goBack: (tabId: string) => Promise<void> }`;

const reflowed = `export interface DesktopBridge {
  open: (
    url: string,
    opts?: {
      a: number;
      b: string;
    },
  ) => Promise<boolean>;
  // a line comment
  group: {
    run: () => void;
  };
  preview: DesktopPreviewBridge;
  counts: () => Promise<
    Record<string, number>
  >;
  map: Map<string, number>;
}

export interface DesktopPreviewBridge {
  goBack: (tabId: string) => Promise<void>;
}`;

test("formatting does not change the contract", () => {
  assert.deepEqual(extract(reflowed), extract(compact));
  assert.equal(extract(compact).DesktopBridge["group.run"], "()=>void");
  assert.equal(extract(compact).DesktopBridge.map, "Map<string,number>");
});

test("added, removed and changed members are named", () => {
  const changed = compact
    .replace("group: {", "extra?: () => void;\n  group: {")
    .replace("goBack: (tabId: string)", "goBack: (tabId: number)")
    .replace("  preview: DesktopPreviewBridge;\n", "");
  assert.deepEqual(compare(extract(compact), extract(changed)), [
    "added    DesktopBridge.extra?: ()=>void",
    "changed  DesktopPreviewBridge.goBack: (tabId:string)=>Promise<void>  ->  (tabId:number)=>Promise<void>",
    "removed  DesktopBridge.preview: DesktopPreviewBridge",
  ]);
});

test("a missing interface throws", () => {
  assert.throws(() => extract("export interface DesktopBridge {}"), /DesktopPreviewBridge not found/);
});
