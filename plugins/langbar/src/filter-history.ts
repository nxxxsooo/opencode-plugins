import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { isEntry, type HistoryEntry } from "./history.ts"
import { HISTORY_MODEL, judge, type Decide, type Judgement, type Model } from "./keep.ts"
import { STATE_DIRECTORY } from "./store.ts"

export interface FilterOptions {
  file: string
  output: string
  apply?: boolean
  decide: Decide
  model: Model
  concurrency?: number
  signal?: AbortSignal
}

interface Line {
  text: string
  entry?: HistoryEntry
  judgement: Judgement
}

function parse(text: string): HistoryEntry | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return isEntry(value) ? value : undefined
  } catch {
    return undefined
  }
}

function readFrom(fd: number, start: number): Buffer {
  const buffer = Buffer.alloc(Math.max(0, fstatSync(fd).size - start))
  let filled = 0
  while (filled < buffer.length) {
    const read = readSync(fd, buffer, filled, buffer.length - filled, start + filled)
    if (!read) break
    filled += read
  }
  return buffer.subarray(0, filled)
}

/** Judges every entry; with `apply`, rewrites the file without losing lines appended meanwhile. */
export async function filterHistory(options: FilterOptions) {
  const { file, output, apply, decide, model, concurrency = 8, signal } = options
  const keptFile = join(output, "kept.jsonl")
  const droppedFile = join(output, "dropped.jsonl")
  const backupFile = join(output, "history.backup.jsonl")
  for (const path of [keptFile, droppedFile, ...(apply ? [backupFile] : [])]) {
    if (existsSync(path)) throw new Error(`${path} already exists. Choose a new output directory.`)
  }
  mkdirSync(output, { recursive: true, mode: 0o700 })
  const before = readFileSync(file)
  if (apply) writeFileSync(backupFile, before, { flag: "wx", mode: 0o600 })

  // An unfinished last line belongs to whoever is still writing it.
  const end = before.lastIndexOf(10) + 1
  const lines: Line[] = before.subarray(0, end).toString("utf8").split("\n").slice(0, -1)
    .map(text => ({ text, entry: parse(text), judgement: { keep: true } }))
  let next = 0
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < lines.length) {
      const line = lines[next++]!
      if (line.entry) line.judgement = await judge(decide, model, line.entry, signal)
      signal?.throwIfAborted()
    }
  }))

  const report = (keep: boolean) => lines.filter(line => line.entry && line.judgement.keep === keep).map(({ entry, judgement }) =>
    JSON.stringify({ ...entry, probabilities: judgement.probabilities, failed: judgement.failed }) + "\n").join("")
  writeFileSync(keptFile, report(true), { flag: "wx", mode: 0o600 })
  writeFileSync(droppedFile, report(false), { flag: "wx", mode: 0o600 })

  if (apply) {
    const old = openSync(file, "r")
    try {
      const current = readFrom(old, 0)
      if (!current.subarray(0, before.length).equals(before)) {
        throw new Error("History changed in place while it was being judged. Nothing was replaced; retry.")
      }
      const kept = lines.filter(line => line.judgement.keep).map(line => line.text + "\n").join("")
      const temp = `${file}.${crypto.randomUUID()}.tmp`
      writeFileSync(temp, Buffer.concat([Buffer.from(kept), current.subarray(end)]), { flag: "wx", mode: 0o600 })
      renameSync(temp, file)
      // A writer that opened the old file just before the rename still writes into it.
      let consumed = current.length
      for (let pass = 0; pass < 2; pass++) {
        const late = readFrom(old, consumed)
        if (late.length) writeFileSync(file, late, { flag: "a" })
        consumed += late.length
        if (!pass) await new Promise(done => setTimeout(done, 200))
      }
    } finally {
      closeSync(old)
    }
  }

  return {
    total: lines.length,
    kept: lines.filter(line => line.judgement.keep).length,
    dropped: lines.filter(line => !line.judgement.keep).length,
    failed: lines.filter(line => line.judgement.failed).length,
    malformed: lines.filter(line => !line.entry).length,
  }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      apply: { type: "boolean", default: false },
      history: { type: "string", default: join(STATE_DIRECTORY, "history.jsonl") },
      model: { type: "string", default: HISTORY_MODEL },
      concurrency: { type: "string", default: "8" },
    },
  })
  const [output] = positionals
  const concurrency = Number(values.concurrency)
  const split = values.model.indexOf("/")
  if (!output || split < 1 || !Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("Usage: bun src/filter-history.ts <output-directory> [--apply] [--history file] [--model provider/model] [--concurrency n]")
  }
  const { OpenCode } = await import("@opencode/client")
  const { discover, headers } = await import("@opencode/client/service")
  const endpoint = await discover()
  if (!endpoint) throw new Error("No running OpenCode service. Start OpenCode and retry.")
  const client = OpenCode.make({ baseUrl: endpoint.url, headers: headers(endpoint) })
  const summary = await filterHistory({
    file: resolve(values.history),
    output: resolve(output),
    apply: values.apply,
    concurrency,
    model: { providerID: values.model.slice(0, split), id: values.model.slice(split + 1) },
    decide: (input, request) => client.experimental.generate.decisions(
      input as Parameters<typeof client.experimental.generate.decisions>[0], request,
    ),
  })
  console.log(`${values.apply ? "Applied" : "Dry run"}: ${summary.kept} kept, ${summary.dropped} dropped of ${summary.total} (${summary.failed} could not be judged, ${summary.malformed} unreadable lines kept).`)
}
