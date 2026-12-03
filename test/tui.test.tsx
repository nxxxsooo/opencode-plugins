import { expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { LanguageSidebar } from "../src/tui.tsx"

test("the sidebar renders EN, DE, pending and history at sidebar width", async () => {
  const setup = await testRender(() => (
    <LanguageSidebar text="#ffffff" muted="#aaaaaa" state={{
      pending: true,
      notes: [
        { en: "Let's talk about this again tomorrow afternoon.", de: "„Lass uns morgen Nachmittag noch einmal darüber reden.“" },
        { en: "See you soon.", de: "„Bis bald.“" },
        { en: "Thanks for your help.", de: "„Danke für deine Hilfe.“" },
      ],
    }} />
  ), { width: 26, height: 20 })
  try {
    await setup.renderOnce()
    const frame = setup.captureCharFrame()
    expect(frame).toContain("Language")
    expect(frame).toContain("Generating…")
    expect(frame).toContain("EN: Let's talk about this")
    expect(frame).toContain("again tomorrow afternoon.")
    expect(frame).toContain("DE: „Lass uns morgen")
    expect(frame).toContain("EN: See you soon.")
    expect(frame).toContain("DE: „Bis bald.“")
    expect(frame).toContain("EN: Thanks for your help.")
  } finally {
    setup.renderer.destroy()
  }
})
