import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, release, totalmem } from "node:os";
import { join } from "node:path";
import { benchDir, dataDir, repoRoot, runningApp, stats, writeBaseline } from "./lib.mjs";

// Fills the top-level metadata and the tree section from the sampler's raw JSON in the data dir.
const app = runningApp();
const file = join(benchDir, "baseline.json");
const baseline = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { results: {} };
const electronNode = app
  ? spawnSync(app.exe, ["-p", "process.versions.node + ' (electron ' + process.versions.electron + ')'"], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      encoding: "utf8",
    }).stdout.trim()
  : null;
writeFileSync(
  file,
  `${JSON.stringify(
    {
      machine: { os: `Windows ${release()}`, cpu: cpus()[0].model.trim(), logicalCpus: cpus().length, ramGiB: Math.round(totalmem() / 2 ** 30) },
      date: new Date().toISOString(),
      app_version: app?.version ?? null,
      server_commit: spawnSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim() || null,
      node_versions: { stock: process.versions.node, electronAsNode: electronNode },
      results: baseline.results,
    },
    null,
    2,
  )}\n`,
);

const rawTree = join(dataDir, "tree.json");
if (!existsSync(rawTree)) {
  writeBaseline("tree", { failed: "no tree.json in the data dir; run sample-tree.ps1 first" });
} else {
  const tree = JSON.parse(readFileSync(rawTree, "utf8"));
  if (tree.failed) {
    writeBaseline("tree", { failed: tree.failed });
  } else {
    const names = Object.keys(tree.samples[0].buckets);
    const pick = (bucket, key) => stats(tree.samples.map((s) => s.buckets[bucket][key]));
    writeBaseline("tree", {
      appUptimeH: Math.round(tree.appUptimeSec / 360) / 10,
      samples: tree.samples.length,
      intervalSec: tree.intervalSec,
      windowSec: tree.windowSec,
      buckets: Object.fromEntries(
        names
          .filter((n) => tree.samples.some((s) => s.buckets[n].n > 0))
          .map((n) => [n, { processes: tree.samples[0].buckets[n].n, privMB: pick(n, "privMB"), wsMB: pick(n, "wsMB"), cpuDeltaS: tree.cpuDeltaS[n] ?? 0 }]),
      ),
      excludedAgentSubtree: {
        processes: tree.samples[0].agentSubtree.n,
        privMB: stats(tree.samples.map((s) => s.agentSubtree.privMB)),
      },
    });
  }
}
console.log(readFileSync(file, "utf8"));
