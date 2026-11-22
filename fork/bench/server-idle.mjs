import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer, connect } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { arg, benchDir, dataDir, repoRoot, runningApp, summarize, writeBaseline, writeRaw } from "./lib.mjs";

const IDLE_SEC = Number(arg("idle", 20));
const RUNS = Number(arg("runs", 3));
const binMjs = join(repoRoot, "apps/server/dist/bin.mjs");

const freePort = () =>
  new Promise((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

const accepts = (port) =>
  new Promise((done) => {
    const c = connect(port, "127.0.0.1", () => (c.destroy(), done(true)));
    c.on("error", () => done(false));
  });

const privateMB = (pid) =>
  Number(spawnSync("pwsh", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).PrivateMemorySize64`], { encoding: "utf8" }).stdout) / 2 ** 20;

async function runOnce(runtime, exe, extraEnv, label) {
  const base = join(dataDir, "server-idle", label);
  rmSync(base, { recursive: true, force: true });
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  const probe = join(base, "probe.json");
  const port = await freePort();
  const env = { ...process.env, ...extraEnv, HOME: home, USERPROFILE: home, T3_BENCH_PROBE: probe };
  for (const k of Object.keys(env)) if (/^(T3CODE_|CLAUDE_CONFIG_DIR$|CODEX_HOME$)/.test(k)) delete env[k];
  const args = ["--require", join(benchDir, "idle-probe.cjs"), binMjs, "--base-dir", join(base, "t3"), "--port", String(port), "--host", "127.0.0.1", "--no-browser"];
  const t0 = performance.now();
  const child = spawn(exe, args, { cwd: home, env, stdio: "ignore", windowsHide: true });
  let exited = null;
  child.on("exit", (code) => (exited = code));
  try {
    while (!(await accepts(port))) {
      if (exited !== null) throw new Error(`server exited with ${exited} before listening`);
      if (performance.now() - t0 > 120_000) throw new Error("not listening after 120 s");
      await sleep(20);
    }
    const listenS = (performance.now() - t0) / 1000;
    await sleep(IDLE_SEC * 1000);
    if (exited !== null) throw new Error(`server exited with ${exited} while idle`);
    const m = JSON.parse(readFileSync(probe, "utf8"));
    return { runtime, listenS, rssMB: m.rss / 2 ** 20, heapUsedMB: m.heapUsed / 2 ** 20, privMB: privateMB(child.pid), cpuS: m.cpuS };
  } catch (error) {
    return { runtime, failed: String(error.message ?? error) };
  } finally {
    // Only the server this script started, plus whatever it spawned.
    if (exited === null) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  }
}

const versionOf = (exe, env) =>
  spawnSync(exe, ["-p", "process.versions.node + ' pc=' + process.config.variables.v8_enable_pointer_compression"], { env: { ...process.env, ...env }, encoding: "utf8" }).stdout.trim();

const app = arg("electron") ? { exe: arg("electron") } : runningApp();
const runtimes = [["stock-node", process.execPath, {}]];
if (app?.exe) runtimes.push(["electron-as-node", app.exe, { ELECTRON_RUN_AS_NODE: "1" }]);

const result = {};
const raw = [];
if (!existsSync(binMjs)) {
  result.failed = "server not built: apps/server/dist/bin.mjs missing";
} else {
  for (const [name, exe, env] of runtimes) {
    // The first launch per runtime fills the compile cache; it is reported apart, not in the median.
    const cold = await runOnce(name, exe, env, `${name}-warmup`);
    const runs = [];
    for (let i = 1; i <= RUNS; i++) runs.push(await runOnce(name, exe, env, `${name}-${i}`));
    raw.push(cold, ...runs);
    const ok = runs.filter((r) => !r.failed);
    result[name] = {
      node: versionOf(exe, env),
      idleSec: IDLE_SEC,
      coldListenS: cold.listenS ?? null,
      ...(ok.length ? summarize(ok, ["listenS", "rssMB", "heapUsedMB", "privMB", "cpuS"]) : {}),
      ...(ok.length < runs.length ? { failed: runs.find((r) => r.failed).failed } : {}),
    };
  }
  if (!app?.exe) result["electron-as-node"] = { failed: "T3 Code is not running and --electron was not given" };
}
writeRaw("server-idle.json", raw);
writeBaseline("server_idle", result);
console.log(JSON.stringify(result, null, 2));
