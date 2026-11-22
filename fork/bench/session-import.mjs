import { open, readdir, stat } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  arg,
  ensureCopy,
  homeCopy,
  measure,
  runChild,
  serverDependency,
  serverModule,
  summarize,
  writeBaseline,
  writeRaw,
} from "./lib.mjs";

// Limits and chunk size from AgentSessionScanner.ts.
const CHUNK_BYTES = 32 * 1024;
const MAX_IMPORT_HISTORY_BYTES = 32 * 2 ** 20;
const MAX_IMPORT_RECORDS = 100_000;

async function largestTranscripts(n) {
  const entries = await readdir(homeCopy, { recursive: true, withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter((e) => e.isFile() && e.name.endsWith(".jsonl"))
      .map(async (e) => {
        const path = join(e.parentPath, e.name);
        return { path, size: (await stat(path)).size };
      }),
  );
  return files.sort((a, b) => b.size - a.size).slice(0, n);
}

async function transcriptSchema() {
  const Schema = await serverDependency("effect/Schema");
  // shortcut: copy of the private TranscriptRecord in AgentSessionScanner.ts; re-sync if upstream changes it.
  const Block = Schema.Struct({ type: Schema.optional(Schema.String), text: Schema.optional(Schema.String) });
  const TranscriptRecord = Schema.Struct({
    type: Schema.optional(Schema.String),
    id: Schema.optional(Schema.String),
    parentId: Schema.optional(Schema.NullOr(Schema.String)),
    name: Schema.optional(Schema.String),
    timestamp: Schema.optional(Schema.String),
    cwd: Schema.optional(Schema.String),
    sessionId: Schema.optional(Schema.String),
    aiTitle: Schema.optional(Schema.String),
    customTitle: Schema.optional(Schema.String),
    isSidechain: Schema.optional(Schema.Boolean),
    isMeta: Schema.optional(Schema.Boolean),
    isCompactSummary: Schema.optional(Schema.Boolean),
    message: Schema.optional(
      Schema.Struct({
        role: Schema.optional(Schema.String),
        content: Schema.optional(Schema.Union([Schema.String, Schema.Array(Block)])),
        model: Schema.optional(Schema.String),
      }),
    ),
    payload: Schema.optional(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        session_id: Schema.optional(Schema.String),
        type: Schema.optional(Schema.String),
        role: Schema.optional(Schema.String),
        message: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
        cwd: Schema.optional(Schema.String),
        history_base: Schema.optional(Schema.Unknown),
        content: Schema.optional(Schema.Array(Block)),
        internal_chat_message_metadata_passthrough: Schema.optional(Schema.Unknown),
      }),
    ),
  });
  return { TranscriptRecord, decode: Schema.decodeUnknownOption(TranscriptRecord) };
}

// Mirrors the per-record reader loop in AgentSessionScanner.ts (readTranscript): one stream-json reader per line, then Schema decode.
async function importFile(path, makeReader, decode) {
  const handle = await open(path, "r");
  const buffer = Buffer.alloc(CHUNK_BYTES);
  let reserved = 0;
  let recordBytes = 0;
  let maxRecordBytes = 0;
  let records = 0;
  let decoded = 0;
  const reserve = (bytes) => {
    reserved += bytes;
    recordBytes += bytes;
  };
  let reader = makeReader(reserve);
  let decoder = new TextDecoder();
  let started = false;
  const finishRecord = () => {
    reader.write(decoder.decode());
    if (decode(reader.finish())._tag === "Some") decoded += 1;
    records += 1;
    maxRecordBytes = Math.max(maxRecordBytes, recordBytes);
    recordBytes = 0;
    reader = makeReader(reserve);
    decoder = new TextDecoder();
    started = false;
  };
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, CHUNK_BYTES, null);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      while (start < chunk.length) {
        const newline = chunk.indexOf(10, start);
        const end = newline === -1 ? chunk.length : newline;
        started = true;
        reader.write(decoder.decode(chunk.subarray(start, end), { stream: true }));
        if (newline === -1) break;
        finishRecord();
        start = newline + 1;
      }
    }
    if (started) finishRecord();
    return { records, decoded, reservedMiB: reserved / 2 ** 20, maxRecordMiB: maxRecordBytes / 2 ** 20 };
  } catch (error) {
    return { records, decoded, parseError: error?.name ?? "Error" };
  } finally {
    await handle.close();
  }
}

async function importOnce(files) {
  const { createTranscriptJsonReader, createTranscriptJsonSelector } = await serverModule("project/AgentSessionJson.ts");
  const { TranscriptRecord, decode } = await transcriptSchema();
  const select = createTranscriptJsonSelector(TranscriptRecord);
  const makeReader = (reserve) => createTranscriptJsonReader(reserve, select);
  return measure(async () => {
    const perFile = [];
    for (const f of files) {
      const t0 = performance.now();
      const r = await importFile(f.path, makeReader, decode);
      perFile.push({
        source: f.path.includes(`${sep}.codex${sep}`) ? "codex" : "claude",
        MiB: f.size / 2 ** 20,
        wallS: (performance.now() - t0) / 1000,
        ...r,
        // The real import stops at these caps; past them this bench is an upper bound.
        overRecordCap: r.records > MAX_IMPORT_RECORDS,
        overHistoryCapIfAllRetained: r.reservedMiB * 2 ** 20 > MAX_IMPORT_HISTORY_BYTES,
      });
    }
    return { perFile };
  });
}

if (process.argv.includes("--child")) {
  console.log(JSON.stringify(await importOnce(JSON.parse(arg("files")))));
} else {
  ensureCopy();
  const files = await largestTranscripts(Number(arg("top", 5)));
  const runs = [];
  for (let i = 0; i < Number(arg("runs", 3)); i++) {
    runs.push(runChild(fileURLToPath(import.meta.url), [...process.argv.slice(2), "--files", JSON.stringify(files)], process.env));
  }
  writeRaw("m2-session-import.json", { runs });
  const ok = runs.filter((r) => !r.failed);
  const result = ok.length
    ? {
        runner: "stock node, server TS imported directly (native type stripping)",
        scope: "createTranscriptJsonReader + selector + TranscriptRecord decode per line on the N largest .jsonl transcripts, sequential; no thread building or DB writes",
        files: ok[0].perFile.map(({ wallS, ...f }) => f),
        ...summarize(ok, ["wallS", "cpuS", "peakRssMB", "loopP99Ms", "loopMaxMs"]),
        perFileWallS: ok[0].perFile.map((_, i) => summarize(ok.map((r) => r.perFile[i]), ["wallS"]).wallS),
        ...(ok.length < runs.length ? { failedRuns: runs.filter((r) => r.failed) } : {}),
      }
    : { failed: runs[0].failed };
  writeBaseline("m2", result);
  console.log(JSON.stringify(result, null, 2));
}
