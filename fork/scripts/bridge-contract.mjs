#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SNAPSHOT = join(root, "fork", "contract", "desktop-bridge.json");
const INTERFACES = ["DesktopBridge", "DesktopPreviewBridge"];
const SKIPPED = {
  "window.previewPictureInPicture (apps/desktop/src/preview-pip-preload.ts)":
    "native picture-in-picture preview; the fork drops the native embedded preview under Tauri",
  "window.__clerk_internal_electron, window.__clerk_internal_electron_passkeys (@clerk/electron preload)":
    "Clerk sign-in, T3 Connect and passkeys are not used by the fork",
};

export function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (src.startsWith("//", i)) {
      while (i < src.length && src[i] !== "\n") i++;
    } else if (src.startsWith("/*", i)) {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
      out += " ";
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

// Splits on `sep` outside (), [], {}, <> and quotes; the `>` of `=>` is not a closer.
function splitTop(body, sep) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < body.length && body[i] !== c) i += body[i] === "\\" ? 2 : 1;
    } else if ("([{<".includes(c)) depth++;
    else if (")]}".includes(c) || (c === ">" && body[i - 1] !== "=")) depth--;
    else if (depth === 0 && sep.includes(c)) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function matchBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  throw new Error("unbalanced braces");
}

export function normalize(type) {
  return type
    .replace(/\s+/g, " ")
    .replace(/\s*([^\w\s$])\s*/g, "$1")
    .replace(/[,;]+([)\]}])/g, "$1")
    .replace(/([:(<,=|])\|/g, "$1")
    .replace(/^\|/, "");
}

function members(body, prefix, out) {
  for (const m of splitTop(body, ";,")) {
    const prop = /^(?:readonly\s+)?([\w$]+)(\??)\s*:\s*([\s\S]*)$/.exec(m);
    const method = /^([\w$]+)(\??)\s*([<(][\s\S]*)$/.exec(m);
    const hit = prop ?? method;
    if (!hit) throw new Error(`cannot parse member: ${m}`);
    const key = prefix + hit[1] + hit[2];
    const type = hit[3].trim();
    if (prop && type.startsWith("{") && matchBrace(type, 0) === type.length - 1) {
      members(type.slice(1, -1), key + ".", out);
    } else {
      out[key] = normalize(type);
    }
  }
  return out;
}

export function extract(src) {
  const clean = stripComments(src.replace(/\r\n/g, "\n"));
  const result = {};
  for (const name of INTERFACES) {
    const head = new RegExp(`export\\s+interface\\s+${name}\\s*(?:<[^{]*>)?\\s*\\{`).exec(clean);
    if (!head) throw new Error(`interface ${name} not found`);
    const open = head.index + head[0].length - 1;
    result[name] = members(clean.slice(open + 1, matchBrace(clean, open)), "", {});
  }
  return result;
}

export function compare(snapshot, current) {
  const lines = [];
  for (const name of new Set([...Object.keys(snapshot), ...Object.keys(current)])) {
    const a = snapshot[name] ?? {};
    const b = current[name] ?? {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) lines.push(`added    ${name}.${k}: ${b[k]}`);
      else if (!(k in b)) lines.push(`removed  ${name}.${k}: ${a[k]}`);
      else if (a[k] !== b[k]) lines.push(`changed  ${name}.${k}: ${a[k]}  ->  ${b[k]}`);
    }
  }
  return lines.sort();
}

function sorted(obj) {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

function main(argv) {
  const mode = argv.find((a) => a === "--write" || a === "--check");
  const ipcAt = argv.indexOf("--ipc");
  const ipc =
    ipcAt >= 0 ? argv[ipcAt + 1] : process.env.BRIDGE_IPC ?? join(root, "packages/contracts/src/ipc.ts");
  if (!mode || (ipcAt >= 0 && !ipc)) {
    console.error("usage: bridge-contract.mjs --write|--check [--ipc <path to ipc.ts>]");
    return 2;
  }
  let current;
  let snapshot;
  try {
    current = extract(readFileSync(ipc, "utf8"));
    if (mode === "--check") snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8")).interfaces;
  } catch (e) {
    console.error(`bridge-contract: ${e.message}`);
    return 2;
  }
  if (mode === "--write") {
    const doc = {
      source: "packages/contracts/src/ipc.ts",
      interfaces: Object.fromEntries(INTERFACES.map((n) => [n, sorted(current[n])])),
      skipped: SKIPPED,
    };
    writeFileSync(SNAPSHOT, JSON.stringify(doc, null, 2) + "\n");
    const count = INTERFACES.reduce((n, i) => n + Object.keys(current[i]).length, 0);
    console.log(`wrote ${relative(root, SNAPSHOT)} (${count} members)`);
    return 0;
  }
  const diff = compare(snapshot, current);
  if (!diff.length) {
    console.log("bridge contract unchanged");
    return 0;
  }
  console.log(`bridge contract changed (${diff.length}):\n${diff.join("\n")}`);
  return 1;
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
