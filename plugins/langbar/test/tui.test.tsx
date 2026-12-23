import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { For } from "solid-js"
import { HistoryDetail, LanguageSidebar, SpeakDialog, clampLines, historyRows, searchText, languageColors, truncateLine, wrapWords } from "../src/tui.tsx"
import { note, speech } from "./fixtures.ts"

const colors = languageColors({
  text: {
    base: RGBA.fromHex("#f8f8f2"),
    muted: RGBA.fromHex("#6272a4"),
    action: { primary: { base: RGBA.fromHex("#bd93f9") } },
    feedback: { warning: { base: RGBA.fromHex("#ffb86c") } },
  },
  background: { raised: { base: RGBA.fromHex("#21222c"), high: RGBA.fromHex("#343746") } },
})

test("theme colours give each language its own badge tone", () => {
  for (const set of [colors, languageColors({})]) {
    expect(new Set([set.accent, set.warning, set.success, set.neutral].map(tone => tone?.toString())).size).toBeGreaterThan(2)
  }
})

test("the sidebar renders labelled EN and DE blocks, pending and history at sidebar width", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{
      pending: true,
      historyCount: 3,
      notes: [
        note("Let's talk about this again tomorrow afternoon.", "„Lass uns morgen Nachmittag noch einmal darüber reden.“", "Natural word order."),
        note("See you soon.", "„Bis bald.“"),
        note("Thanks for your help.", "„Danke für deine Hilfe.“"),
      ],
    }} />
  ), { width: 30, height: 28 })
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    const lines = frame.split("\n")
    expect(frame).toContain("Language")
    expect(frame).toContain("Generating…")
    expect(frame).toContain(" EN  Let's talk about this")
    expect(frame).toContain(" DE  „Lass uns morgen")
    expect(frame).toContain("Natural word order.")
    expect(frame).toContain("History (3)")
    expect(frame).not.toContain("Earlier")
    expect(frame).not.toContain("See you soon.")
    expect(frame).not.toContain("Thanks for your help.")
    // The sidebar note sits flat on the panel: no card inset, no card colour.
    const first = lines.findIndex(line => line.includes(" EN  Let's talk"))
    expect(lines[first]!.startsWith(" EN  Let's talk")).toBe(true)
    const spans = setup.captureSpans().lines
    expect(spans.every(line => line.spans.every(span => span.bg.toString() !== colors.card!.toString()))).toBe(true)
    // Wrapped lines hang under the text column, not under the badge.
    expect(lines[first + 1]!.startsWith("     ")).toBe(true)
    // A blank line separates the latest EN block from its DE block.
    const de = lines.findIndex(line => line.includes(" DE  „Lass uns"))
    expect(lines[de - 1]!.trim()).toBe("")
  } finally {
    setup.renderer.destroy()
  }
})

test("history rows render one line with an ellipsis and date and title", async () => {
  const width = 76
  const rows = historyRows([{
    time: "2026-12-03T17:25:00+08:00", sessionID: "ses_1", title: "Test conversation", directory: "/work",
    ...note("I would like to move our meeting to next Thursday afternoon so we have enough time to review the draft.",
      "„Ich würde unser Treffen gern auf nächsten Donnerstag verschieben.“"),
  }, {
    time: "2026-12-02T09:30:00+08:00", sessionID: "ses_2", title: "First session", directory: "/work",
    ...note("See you there.", "„Wir sehen uns dort.“"),
  }], width)
  // Render the options supplied to OpenCode's select dialog without starting a client.
  const setup = await testRender(() => (
    <box flexDirection="column" paddingX={4}>
      <text><b>Language history</b></text>
      <For each={rows}>
        {row => <text wrapMode="none">{row.title} <span style={{ fg: colors.muted }}>{row.description}</span></text>}
      </For>
    </box>
  ), { width, height: 5 })
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    expect(frame).toContain("Language history")
    expect(frame).toMatch(/I would like .+… 2026-12-03 17:25 · Test conversation/)
    expect(frame).toContain("See you there. 2026-12-02 09:30 · First session")
    expect(truncateLine("中英文", 5)).toBe("中英…")
    expect(truncateLine("élong", 2)).toBe("é…")
    expect(truncateLine("  two \n lines  ", 20)).toBe("two lines")
  } finally {
    setup.renderer.destroy()
  }
})

test("the history detail pads its content like a host dialog and sizes to it", async () => {
  const setup = await testRender(() => (
    <HistoryDetail colors={colors} maxHeight={30} entry={{
      time: "2026-12-03T17:27:42.885+08:00", sessionID: "ses_1", title: "Langbar", directory: "/work",
      source: "做个history 本地存个jsonl",
      translations: [
        { language: "fr", text: "Ajoute un historique et enregistre les notes." },
        { language: "ja", text: "履歴を追加してローカルに保存して。" },
      ],
    }} />
  ), { width: 60, height: 24 })
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    const lines = frame.split("\n")
    const at = (text: string) => lines.findIndex(line => line.includes(text))
    expect(lines[at("Language note")]!.startsWith("   Language note")).toBe(true)
    expect(frame).toContain("2026-12-03 17:27 · Langbar · /work")
    expect(frame).not.toContain("17:27:42")
    // Side inset 3 plus the card's own 2-cell padding, on the raised card colour.
    const org = at(" ORG  做个history")
    const en = at(" FR   Ajoute un historique")
    expect(en).toBeGreaterThan(org)
    expect(lines[en]!.startsWith("      FR   Ajoute un historique")).toBe(true)
    expect(frame).toContain(" JA   履歴を追加")
    expect(lines[org - 1]!.trim()).toBe("")
    expect(setup.captureSpans().lines[org - 1]!.spans.some(span => span.bg.toString() === colors.card!.toString())).toBe(true)
    // The text column stops 3 + 2 cells short of the right edge.
    expect(lines.every(line => line.slice(-5).trim() === "")).toBe(true)
    // The dialog sizes to its content: the footer follows the card, not the bottom of the screen.
    const footer = at("esc back")
    expect(footer).toBeLessThan(18)
    expect(lines[footer]!.startsWith("   esc back")).toBe(true)
    expect(lines[footer - 1]!.trim()).toBe("")
    expect(lines[footer + 1]!.trim()).toBe("")
  } finally {
    setup.renderer.destroy()
  }
})

test("wrapping and clamping keep every line within the column and end the fold in an ellipsis", () => {
  const text = "Take a look at some of the notes and conclusions from this afternoon's weekly report meeting."
  const lines = wrapWords(text, 20)
  expect(lines.every(line => Bun.stringWidth(line) <= 20)).toBe(true)
  expect(lines.join(" ")).toBe(text)
  expect(wrapWords("Supercalifragilisticexpialidocious", 10)).toEqual(["Supercalif", "ragilistic", "expialidoc", "ious"])
  const folded = clampLines(text, 20, 3)!.split("\n")
  expect(folded).toHaveLength(3)
  expect(folded.every(line => Bun.stringWidth(line) <= 20)).toBe(true)
  expect(folded[2]!.endsWith("…")).toBe(true)
  expect(clampLines("Short enough.", 20, 3)).toBeUndefined()
})

test("a long sidebar note folds to four lines per language and expands and collapses on click", async () => {
  const long = "Take a look at some of the notes and conclusions from this afternoon's weekly report meeting. We've already gone over the meeting in more detail. At the meeting, Mr. Ben mentioned that the audio files in question might not have come from that platform."
  const german = "„Schau dir ein paar Notizen und Schlussfolgerungen aus der wöchentlichen Berichtsbesprechung von heute Nachmittag an. Wir haben die Besprechung schon ausführlicher durchgesprochen.“"
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, historyCount: 1, notes: [note(long, german)] }} />
  ), { width: 38, height: 60 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const folded = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(folded)
    const lines = folded.split("\n")
    const en = lines.findIndex(line => line.startsWith(" EN  Take a look"))
    const de = lines.findIndex(line => line.startsWith(" DE  „Schau dir"))
    // Four EN rows, then the blank separator, then DE.
    expect(de - en).toBe(5)
    expect(lines[en + 3]!.trimEnd().endsWith("…")).toBe(true)
    expect(lines[de + 3]!.trimEnd().endsWith("…")).toBe(true)
    expect(folded).not.toContain("might not have come")
    const toggle = lines.findIndex(line => line.includes("▾ Show more"))
    expect(toggle).toBeGreaterThan(de + 3)

    await setup.mockMouse.click(3, toggle)
    await setup.renderOnce()
    const open = setup.captureCharFrame()
    expect(open).toContain("might not have come")
    expect(open).toContain("▴ Show less")
    expect(open).not.toContain("…")

    const less = open.split("\n").findIndex(line => line.includes("▴ Show less"))
    await setup.mockMouse.click(3, less)
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("▾ Show more")
  } finally {
    setup.renderer.destroy()
  }
})

test("a short sidebar note shows no fold toggle", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, historyCount: 1, notes: [note("See you soon.", "„Bis bald.“")] }} />
  ), { width: 38, height: 12 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    expect(setup.captureCharFrame()).not.toContain("Show more")
  } finally {
    setup.renderer.destroy()
  }
})

const entry = { time: "2026-12-23T10:15:00+08:00", sessionID: "ses_1", title: "Parts call", directory: "/work", ...speech }

test("the sidebar shows Listening, errors and a folded speaking note", async () => {
  const listening = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, listening: true, error: "Speaking feedback failed: refused", notes: [], historyCount: 0 }} />
  ), { width: 38, height: 12 })
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, historyCount: 2, notes: [speech] }} />
  ), { width: 38, height: 50 })
  try {
    await listening.renderOnce()
    expect(listening.captureCharFrame()).toContain("Listening…")
    expect(listening.captureCharFrame()).toContain("Speaking feedback failed:")
    await setup.renderOnce()
    await setup.renderOnce()
    const folded = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(folded)
    expect(folded).toContain(" SPEAKING  take-1.m4a")
    expect(folded).toContain("Clear and steady")
    expect(folded).not.toContain("Practice:")
    const lines = folded.split("\n")
    const top = lines.findIndex(line => line.includes("SPEAKING"))
    const toggle = lines.findIndex(line => line.includes("▾ Show more"))
    // Eight text rows and the blank row above the toggle.
    expect(toggle - top).toBe(10)
    await setup.mockMouse.click(3, toggle)
    await setup.renderOnce()
    const open = setup.captureCharFrame()
    expect(open).toContain("Practice:")
    expect(open).toContain("▴ Show less")
  } finally {
    listening.renderer.destroy()
    setup.renderer.destroy()
  }
})

test("history marks and searches speaking entries and the detail shows all of it", async () => {
  expect(historyRows([entry], 100)[0]!.title.startsWith("♪ Speaking: Clear")).toBe(true)
  for (const term of ["speaking", "take-1.m4a", "landed cost", "sounded like coat"]) {
    expect(searchText(entry)).toContain(term)
  }
  const setup = await testRender(() => <HistoryDetail colors={colors} maxHeight={50} entry={entry} />, { width: 70, height: 48 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    for (const text of [
      "Speaking note", "Parts call · /work", "File: take-1.m4a", "Overall", "Strength", "Pausing and stress",
      "Pronunciation", "00:05 quote", "Heard: sounded like coat", "Aim: start with kw", "Practice", "esc back",
    ]) expect(frame).toContain(text)
    expect(frame).not.toContain("What you typed")
  } finally {
    setup.renderer.destroy()
  }
})

test("the speak dialog names the model and then the file that Enter sends", async () => {
  const sent: string[] = []
  const setup = await testRender(() => (
    <SpeakDialog model="openai/gpt-6.3-astra" colors={colors} submit={path => sent.push(path)} />
  ), { width: 70, height: 16 })
  try {
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Enter sends the file to openai/gpt-6.3-astra.")
    await setup.mockInput.pasteBracketedText("/tmp/My\\ take.mp3")
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    expect(frame).toContain("Enter sends My take.mp3 to openai/gpt-6.3-astra.")
    setup.mockInput.pressEnter()
    await setup.renderOnce()
    expect(sent).toEqual(["/tmp/My\\ take.mp3"])
  } finally {
    setup.renderer.destroy()
  }
})

const typedEnglish = {
  source: "I have went to the warehouse yesterday.",
  language: "en",
  correction: "I went to the warehouse yesterday.",
  reason: "Use the past tense with “yesterday”.",
  translations: [{ language: "zh", text: "我昨天去了仓库。" }, { language: "de", text: "„Ich war gestern im Lager.“" }],
}

test("the sidebar shows the original first, its correction, then CN and DE", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, historyCount: 1, notes: [typedEnglish] }} />
  ), { width: 40, height: 24 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    const at = (text: string) => frame.split("\n").findIndex(line => line.includes(text))
    expect(at(" ORG  I have went")).toBeGreaterThan(0)
    expect(at("✓ I went to the")).toBeGreaterThan(at(" ORG "))
    expect(at("Use the past tense")).toBeGreaterThan(at("✓ I went"))
    expect(at(" CN   我昨天")).toBeGreaterThan(at("Use the past tense"))
    expect(at(" DE   „Ich war")).toBeGreaterThan(at(" CN "))
    expect(frame.match(/Use the past/g)).toHaveLength(1)
  } finally {
    setup.renderer.destroy()
  }
})

test("a long original folds like a translation", async () => {
  const source = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of a long pasted message.`).join("\n\n")
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{ pending: false, historyCount: 1, notes: [{ ...typedEnglish, correction: undefined, reason: undefined, source }] }} />
  ), { width: 38, height: 60 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const folded = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(folded)
    expect(folded).not.toContain("Paragraph 5")
    const lines = folded.split("\n")
    const toggle = lines.findIndex(line => line.includes("▾ Show more"))
    expect(toggle).toBeLessThan(16)
    await setup.mockMouse.click(3, toggle)
    await setup.renderOnce()
    expect(setup.captureCharFrame()).toContain("Paragraph 12")
  } finally {
    setup.renderer.destroy()
  }
})

test("the history detail shows the original once, as its first card", async () => {
  const setup = await testRender(() => (
    <HistoryDetail colors={colors} maxHeight={30} entry={{ time: "2026-12-23T10:00:00+08:00", sessionID: "ses_1", title: "Stock", directory: "/work", ...typedEnglish }} />
  ), { width: 60, height: 24 })
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    if (process.env.LANGBAR_SHOW_FRAMES) console.log(frame)
    expect(frame.match(/I have went/g)).toHaveLength(1)
    expect(frame).toContain(" ORG ")
    expect(frame).not.toContain("What you typed")
  } finally {
    setup.renderer.destroy()
  }
})
