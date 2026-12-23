import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { listen, parsePath, parseSpeech, readRecording, wavSeconds } from "../src/speech.ts"
import { speech } from "./fixtures.ts"

let directory: string
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), "langbar-speech-")) })
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })

const { kind: _kind, file: _file, ...feedback } = speech

test("dragged, quoted, escaped and home paths parse", () => {
  const home = "/Users/me"
  expect(parsePath("/tmp/a.mp3 ", home)).toBe("/tmp/a.mp3")
  expect(parsePath("~/take 1.m4a", home)).toBe("/Users/me/take 1.m4a")
  expect(parsePath("/tmp/My\\ Take\\ \\(2\\).wav", home)).toBe("/tmp/My Take (2).wav")
  expect(parsePath("'/tmp/it'\\''s here.ogg'", home)).toBe("/tmp/it's here.ogg")
  expect(parsePath("'/tmp/back\\slash.ogg'", home)).toBe("/tmp/back\\slash.ogg")
  expect(parsePath("\"/tmp/say \\\"hi\\\".webm\"", home)).toBe("/tmp/say \"hi\".webm")
  expect(() => parsePath("  ", home)).toThrow("Enter the path")
  expect(() => parsePath("take.mp3", home)).toThrow("absolute path")
})

function wav(seconds: number, rate = 8000) {
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt32LE(rate, 28)
  header.write("data", 36)
  header.writeUInt32LE(seconds * rate, 40)
  return header
}

test("a recording is validated before it is read", async () => {
  const put = (name: string, content: Buffer | string) => {
    writeFileSync(join(directory, name), content)
    return join(directory, name)
  }
  await expect(readRecording(join(directory, "none.mp3"))).rejects.toThrow("File not found.")
  await expect(readRecording(put("a.flac", "x"))).rejects.toThrow("Unsupported format")
  await expect(readRecording(put("empty.mp3", ""))).rejects.toThrow("empty")
  await expect(readRecording(put("a.webm", "x"))).rejects.toThrow("WebM as video")
  const branded = await readRecording(put("phone.m4a", "\0\0\0\x1cftypisom\0\0"))
  expect(Buffer.from(branded.uri.split(",")[1]!, "base64").toString("latin1", 4, 12)).toBe("ftypM4A ")
  const big = put("big.mp3", "x")
  truncateSync(big, 38 * 1024 * 1024)
  await expect(readRecording(big)).rejects.toThrow("too large")
  expect(wavSeconds(wav(1201))).toBe(1201)
  await expect(readRecording(put("long.wav", wav(1201)))).rejects.toThrow("longer than 20 minutes")
  expect((await readRecording(put("short.WAV", wav(3)))).uri).toStartWith("data:audio/wav;base64,")
  expect(await readRecording(put("My take.m4a", "abc"))).toEqual({
    file: "My take.m4a", uri: "data:audio/mp4;base64,YWJj", name: "recording.m4a",
  })
})

test("feedback is parsed strictly", () => {
  expect(parseSpeech(JSON.stringify(feedback))).toEqual(feedback)
  expect(parseSpeech("```json\n" + JSON.stringify(feedback) + "\n```")).toEqual(feedback)
  expect(parseSpeech(JSON.stringify({ ...feedback, pausing: [], pronunciation: [] })).pausing).toEqual([])
  expect(() => parseSpeech("{\"error\": \"No audible speech.\"}")).toThrow("No audible speech.")
  expect(() => parseSpeech("Sounds good!")).toThrow("readable")
  const point = feedback.pausing[0]!
  for (const bad of [
    { ...feedback, score: 7 },
    { ...feedback, strength: "" },
    { ...feedback, practice: "No pause marks." },
    { ...feedback, pausing: [point, point, point, point] },
    { ...feedback, pausing: [{ ...point, at: "2s" }] },
    { ...feedback, pronunciation: [point] },
  ]) expect(() => parseSpeech(JSON.stringify(bad))).toThrow("incomplete")
})

function sessions(generate: () => Promise<{ text: string }>) {
  const calls: [string, any][] = []
  return {
    calls,
    session: {
      create: async (input: unknown) => (calls.push(["create", input]), { id: "ses_temp" }),
      generate: async (input: unknown) => (calls.push(["generate", input]), generate()),
      remove: async (input: unknown) => { calls.push(["remove", input]) },
    } as any,
  }
}

const request = (temporary: Set<string>, signal = new AbortController().signal) => ({
  parentID: "ses_1", directory: "/work", model: { providerID: "openai", id: "gpt-6.3-astra" },
  recording: { uri: "data:audio/mpeg;base64,YWJj", name: "recording.mp3" }, temporary, signal,
})

test("the temporary session is a child, is listed while listening and is removed", async () => {
  const temporary = new Set<string>()
  const fake = sessions(async () => {
    expect(temporary.has("ses_temp")).toBe(true)
    return { text: JSON.stringify(feedback) }
  })
  expect(await listen(fake.session, request(temporary))).toEqual(feedback)
  expect(fake.calls.map(call => call[0])).toEqual(["create", "generate", "remove"])
  expect(fake.calls[0]![1]).toMatchObject({ parentID: "ses_1", location: { directory: "/work" }, model: { id: "gpt-6.3-astra" } })
  expect(fake.calls[1]![1].files).toEqual([{ uri: "data:audio/mpeg;base64,YWJj", name: "recording.mp3" }])
  expect(fake.calls[2]![1]).toEqual({ sessionID: "ses_temp" })
  expect(temporary.size).toBe(0)
})

test("the temporary session is removed after a model error, bad output and abort", async () => {
  const abort = new AbortController()
  for (const [generate, message, signal] of [
    [async () => { throw new Error("Provider refused") }, "Provider refused", undefined],
    [async () => ({ text: "no" }), "readable", undefined],
    [async () => { abort.abort(); throw abort.signal.reason }, "abort", abort.signal],
  ] as const) {
    const temporary = new Set<string>()
    const fake = sessions(generate)
    await expect(listen(fake.session, request(temporary, signal))).rejects.toThrow(message)
    expect(fake.calls.map(call => call[0])).toEqual(["create", "generate", "remove"])
    expect(temporary.size).toBe(0)
  }
  const fake = sessions(async () => ({ text: "" }))
  await expect(listen(fake.session, request(new Set(), abort.signal))).rejects.toThrow()
  expect(fake.calls).toEqual([])
})
