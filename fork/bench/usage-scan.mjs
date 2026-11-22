import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { arg, ensureCopy, homeCopy, measure, runChild, serverModule, summarize, writeBaseline, writeRaw } from "./lib.mjs";

async function scanOnce() {
  const { listTranscriptFiles, readTranscriptRecords } = await serverModule("usage/usageTranscriptReader.ts");
  const { claudeUsageFormat } = await serverModule("provider/Drivers/claudeUsage.ts");
  const { codexUsageFormat } = await serverModule("provider/Drivers/codexUsage.ts");
  const home = homedir();
  const sources = [
    ["claude", join(home, ".claude", "projects"), claudeUsageFormat],
    ["codex", join(home, ".codex", "sessions"), codexUsageFormat],
  ];
  return measure(async () => {
    const counts = {};
    for (const [name, dir, format] of sources) {
      const c = (counts[name] = { files: 0, MiB: 0, records: 0, failed: 0 });
      if (!existsSync(dir)) continue;
      const { files } = await listTranscriptFiles(dir, 0);
      c.files = files.length;
      c.MiB = files.reduce((n, f) => n + f.size, 0) / 2 ** 20;
      const queue = files.values();
      // Same as TRANSCRIPT_READ_CONCURRENCY in UsageService.ts.
      const worker = async () => {
        for (const f of queue) {
          const r = await readTranscriptRecords(f.path, format);
          if (r === null) c.failed += 1;
          else c.records += r.records.length + r.tailRecords.length;
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
    }
    return { counts };
  });
}

if (process.argv.includes("--child")) {
  console.log(JSON.stringify(await scanOnce()));
} else {
  const copy = ensureCopy();
  const runs = [];
  for (let i = 0; i < Number(arg("runs", 3)); i++) {
    runs.push(
      runChild(fileURLToPath(import.meta.url), process.argv.slice(2), {
        ...process.env,
        USERPROFILE: homeCopy,
        HOME: homeCopy,
      }),
    );
  }
  writeRaw("m1-usage-scan.json", { copy, runs });
  const ok = runs.filter((r) => !r.failed);
  const result = ok.length
    ? {
        runner: "stock node, server TS imported directly (native type stripping)",
        scope: "listTranscriptFiles + readTranscriptRecords with claude/codex formats, concurrency 4; no UsageService dedupe, aggregation or cache",
        copy,
        counts: ok[0].counts,
        ...summarize(ok, ["wallS", "cpuS", "peakRssMB", "loopP99Ms", "loopMaxMs"]),
        ...(ok.length < runs.length ? { failedRuns: runs.filter((r) => r.failed) } : {}),
      }
    : { failed: runs[0].failed };
  writeBaseline("m1", result);
  console.log(JSON.stringify(result, null, 2));
}
