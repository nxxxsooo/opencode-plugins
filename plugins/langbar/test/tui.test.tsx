import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { For } from "solid-js"
import { HistoryDetail, LanguageSidebar, historyRows, languageColors, truncateLine } from "../src/tui.tsx"

const colors = languageColors({
  text: {
    base: RGBA.fromHex("#f8f8f2"),
    muted: RGBA.fromHex("#6272a4"),
    action: { primary: { base: RGBA.fromHex("#bd93f9") } },
    feedback: { warning: { base: RGBA.fromHex("#ffb86c") } },
  },
  background: { raised: { base: RGBA.fromHex("#21222c"), high: RGBA.fromHex("#343746") } },
})

test("theme colours give EN and DE distinct badge tones", () => {
  expect(colors.en.toString()).not.toBe(colors.de.toString())
  const fallback = languageColors({})
  expect(fallback.en).toBeDefined()
  expect(fallback.de).toBeDefined()
})

test("the sidebar renders labelled EN and DE blocks, pending and history at sidebar width", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} openHistory={() => {}} state={{
      pending: true,
      historyCount: 3,
      notes: [
        { en: "Let's talk about this again tomorrow afternoon.", de: "„Lass uns morgen Nachmittag noch einmal darüber reden.“", reason: "Natural word order." },
        { en: "See you soon.", de: "„Bis bald.“" },
        { en: "Thanks for your help.", de: "„Danke für deine Hilfe.“" },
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
    en: "I would like to move our meeting to next Thursday afternoon so we have enough time to review the draft.",
    de: "„Ich würde unser Treffen gern auf nächsten Donnerstag verschieben.“",
  }, {
    time: "2026-12-02T09:30:00+08:00", sessionID: "ses_2", title: "First session", directory: "/work",
    en: "See you there.", de: "„Wir sehen uns dort.“",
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
      en: "Add a history view and save the entries locally in a JSONL file.",
      de: "„Bau eine Verlaufsansicht ein und speichere die Einträge lokal.“",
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
    const en = at(" EN  Add a history")
    expect(lines[en]!.startsWith("      EN  Add a history")).toBe(true)
    expect(lines[en - 1]!.trim()).toBe("")
    expect(setup.captureSpans().lines[en - 1]!.spans.some(span => span.bg.toString() === colors.card!.toString())).toBe(true)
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
