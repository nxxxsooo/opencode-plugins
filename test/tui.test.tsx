import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { LanguageSidebar, languageColors } from "../src/tui.tsx"

const colors = languageColors({
  text: {
    base: RGBA.fromHex("#f8f8f2"),
    muted: RGBA.fromHex("#6272a4"),
    action: { primary: { base: RGBA.fromHex("#bd93f9") } },
    feedback: { warning: { base: RGBA.fromHex("#ffb86c") } },
  },
})

test("theme colours give EN and DE distinct badge tones", () => {
  expect(colors.en.toString()).not.toBe(colors.de.toString())
  const fallback = languageColors({})
  expect(fallback.en).toBeDefined()
  expect(fallback.de).toBeDefined()
})

test("the sidebar renders labelled EN and DE blocks, pending and history at sidebar width", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar colors={colors} state={{
      pending: true,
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
    expect(frame).toContain("── Earlier ──")
    expect(frame).toContain(" EN  See you soon.")
    expect(frame).toContain(" DE  „Bis bald.“")
    expect(frame).toContain(" EN  Thanks for your help.")
    // Wrapped lines hang under the text column, not under the badge.
    const first = lines.findIndex(line => line.includes(" EN  Let's talk"))
    expect(lines[first + 1]!.startsWith("     ")).toBe(true)
    // A blank line separates the latest EN block from its DE block.
    const de = lines.findIndex(line => line.includes(" DE  „Lass uns"))
    expect(lines[de - 1]!.trim()).toBe("")
  } finally {
    setup.renderer.destroy()
  }
})
