// Preloaded into the server with --require; only the first process writes, so child workers do not overwrite it.
const out = process.env.T3_BENCH_PROBE;
if (out && !process.env.T3_BENCH_PROBE_OWNER) {
  process.env.T3_BENCH_PROBE_OWNER = String(process.pid);
  const write = () => {
    const cpu = process.cpuUsage();
    const fs = require("node:fs");
    try {
      fs.writeFileSync(`${out}.tmp`, JSON.stringify({ ...process.memoryUsage(), cpuS: (cpu.user + cpu.system) / 1e6 }));
      fs.renameSync(`${out}.tmp`, out);
    } catch {} // the parent may hold the file open; the next tick retries
  };
  setInterval(write, 1000).unref();
}
