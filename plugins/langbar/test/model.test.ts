import { expect, test } from "bun:test"
import { fileName, headline, matching, quotePath, speechSummary, stamp, type Entry } from "../gui/model.ts"
import { parsePath } from "../src/speech.ts"
import { speech } from "./fixtures.ts"

const base = { time: "2026-12-23T09:12:00+08:00", sessionID: "ses_one", title: "Quote", directory: "/work" }
const typed: Entry = {
  ...base,
  source: "send quote thursday",
  translations: [{ language: "en", text: "Send the quote on Thursday." }, { language: "de", text: "Schick das Angebot am Donnerstag." }],
}
const spoken: Entry = { ...base, ...speech }

test("a picked path reaches the server unchanged", () => {
  for (const path of ["/tmp/take 1.m4a", "/tmp/it's here.ogg", "/tmp/back\\slash.mp3", "/tmp/say \"hi\" $(x).wav"]) {
    expect(parsePath(quotePath(path))).toBe(path)
  }
})

test("the chooser shows the file name of a picked or typed path", () => {
  expect(fileName("/tmp/take (2).mp3")).toBe("take (2).mp3")
  expect(fileName("/tmp/back\\slash.mp3")).toBe("back\\slash.mp3")
  expect(fileName("'/tmp/My Take.wav'", true)).toBe("My Take.wav")
  expect(fileName("/tmp/My\\ Take.wav ", true)).toBe("My Take.wav")
  expect(fileName("   ", true)).toBe("")
})

test("history search needs every word, across typed and speaking notes", () => {
  expect(matching([typed, spoken], "")).toEqual([typed, spoken])
  expect(matching([typed, spoken], "QUOTE  donnerstag")).toEqual([typed])
  expect(matching([typed, spoken], "speaking")).toEqual([spoken])
  expect(matching([typed, spoken], speech.practice)).toEqual([spoken])
  expect(matching([typed, spoken], "donnerstag speaking")).toEqual([])
})

test("history rows show the local time and the first line of a note", () => {
  expect(stamp(typed)).toBe("2026-12-23 09:12")
  expect(headline(typed)).toBe("Send the quote on Thursday.")
  expect(headline(spoken)).toBe(speech.overall)
})

test("a speaking summary says when there is nothing to fix", () => {
  expect(speechSummary({ ...speech, pausing: [], pronunciation: [] })).toContain("Nothing clear to fix.")
  expect(speechSummary(speech)).not.toContain("Nothing clear to fix.")
})
