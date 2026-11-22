import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

export const benchDir = dirname(fileURLToPath(import.meta.url));

export function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

export const dataDir = resolve(arg("data", join(tmpdir(), "t3code-bench")));
export const repoRoot = resolve(arg("root", join(benchDir, "..", "..")));

export const serverModule = (rel) => import(pathToFileURL(join(repoRoot, "apps/server/src", rel)).href);
// Resolve the server's own copy so schemas built here share its effect instance.
export const serverDependency = (spec) =>
  import(pathToFileURL(createRequire(join(repoRoot, "apps/server/package.json")).resolve(spec)).href);

const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const spreadPct = median === 0 ? 0 : ((sorted.at(-1) - sorted[0]) / median) * 100;
  return { runs: values.map((v) => round(v, 2)), median: round(median, 2), spreadPct: round(spreadPct) };
}

export function summarize(runs, keys) {
  return Object.fromEntries(keys.map((k) => [k, stats(runs.map((r) => r[k]))]));
}

export async function measure(fn) {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const startRssMB = process.memoryUsage().rss / 2 ** 20;
  delay.enable();
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  const detail = await fn();
  const wallS = (performance.now() - t0) / 1000;
  const cpu = process.cpuUsage(cpu0);
  delay.disable();
  return {
    wallS,
    cpuS: (cpu.user + cpu.system) / 1e6,
    // maxRSS is the process peak working set in KiB on Windows, including module load.
    peakRssMB: process.resourceUsage().maxRSS / 1024,
    startRssMB,
    loopP99Ms: delay.percentile(99) / 1e6,
    loopMaxMs: delay.max / 1e6,
    ...detail,
  };
}

const scrub = (text) => text.replace(/([A-Za-z]:)?[\\/][^\s"'|]*[\\/][^\s"'|]*/g, "<path>");

// baseline.json is committed: aggregate numbers only, with any path in a failure reason scrubbed.
export function writeBaseline(key, value) {
  const file = join(benchDir, "baseline.json");
  const baseline = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { results: {} };
  baseline.results[key] = JSON.parse(scrub(JSON.stringify(value)));
  writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
}

export function writeRaw(name, value) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, name), JSON.stringify(value, null, 2));
}

// Each run gets a fresh process so peak RSS and JIT state do not carry over.
export function runChild(script, args, env) {
  const r = spawnSync(process.execPath, [script, "--child", ...args], {
    env,
    encoding: "utf8",
    maxBuffer: 64 * 2 ** 20,
  });
  const last = r.stdout.trim().split("\n").at(-1);
  if (r.status !== 0 || !last?.startsWith("{")) {
    return { failed: `exit ${r.status}: ${(r.stderr || r.stdout).trim().split("\n").slice(-3).join(" | ")}` };
  }
  return JSON.parse(last);
}

export const homeCopy = join(dataDir, "home-copy");
const SOURCES = [".claude/projects", ".codex/sessions"];
const COPY_CAP_BYTES = 20 * 2 ** 30;
const isTranscript = (name) => name.endsWith(".jsonl") || name.endsWith(".jsonl.zst");

function listTranscripts(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && isTranscript(e.name))
    .map((e) => {
      const path = join(e.parentPath, e.name);
      return { path, size: statSync(path).size };
    });
}

// Copies only transcript files, read-only on the source; over the cap it keeps the largest files.
export function ensureCopy() {
  const marker = join(dataDir, "home-copy.json");
  if (existsSync(marker)) return JSON.parse(readFileSync(marker, "utf8"));
  const home = homedir();
  const files = SOURCES.flatMap((s) => listTranscripts(join(home, s)));
  const totalBytes = files.reduce((n, f) => n + f.size, 0);
  let picked = files;
  if (totalBytes > COPY_CAP_BYTES) {
    let budget = COPY_CAP_BYTES;
    picked = [...files].sort((a, b) => b.size - a.size).filter((f) => (budget -= f.size) >= 0);
  }
  for (const f of picked) {
    const to = join(homeCopy, relative(home, f.path));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(f.path, to);
    const { atime, mtime } = statSync(f.path);
    utimesSync(to, atime, mtime);
  }
  const summary = {
    sourceFiles: files.length,
    sourceGiB: totalBytes / 2 ** 30,
    copiedFiles: picked.length,
    copiedGiB: picked.reduce((n, f) => n + f.size, 0) / 2 ** 30,
    subset: picked.length < files.length,
  };
  writeFileSync(marker, JSON.stringify(summary));
  return summary;
}

// Path and version of the running T3 Code desktop exe, read-only via CIM.
export function runningApp() {
  const ps = `$p = Get-CimInstance Win32_Process -Filter "Name like 'T3 Code%'" | Select-Object -First 1; if ($p) { @{ exe = $p.ExecutablePath; version = (Get-Item $p.ExecutablePath).VersionInfo.FileVersion } | ConvertTo-Json -Compress }`;
  const r = spawnSync("pwsh", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}
