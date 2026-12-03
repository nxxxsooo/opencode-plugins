import { describe, expect, test } from "bun:test"
import { parseNote, typedText } from "../src/note.ts"

describe("prompt filtering", () => {
  test.each([
    "ok", "好", "可以", "go", "继续！", " /reload ", "/test with arguments",
    "/Users/mingjian/Documents", "~/Some/file", "./foo", "../foo", "`src/index.ts`", "README.md", '"/some/file with spaces"',
    "```ts\nconst a = 1\n```",
  ])("skips %s", text => {
    expect(typedText({ text })).toBeUndefined()
  })

  test.each(["<background-result", "<system-update>", "<hindsight_knowledge>", "<skill_content>"])(
    "skips harness input containing %s", marker => {
      expect(typedText({ text: `Forwarded update:\n${marker}` })).toBeUndefined()
    },
  )

  test("skips child sessions, synthetic parts and injected steer", () => {
    const text = "Could you check this?"
    expect(typedText({ text, parentID: "ses_parent" })).toBeUndefined()
    expect(typedText({ text, synthetic: true })).toBeUndefined()
    expect(typedText({ text, metadata: { source: "plugin.steer" } })).toBeUndefined()
    expect(typedText({ text, metadata: { anotherReference: { sessionID: "ses_source" } } })).toBeUndefined()
    expect(typedText({ text, metadata: { command: "test" } })).toBeUndefined()
  })

  test.each(["明天下午我们再聊这件事。", "I have went there twice.", "可以，明天下午再聊。"])(
    "keeps %s", text => expect(typedText({ text })).toBe(text),
  )

  test.each([
    ["不是这个原因 [Image 1] 是 [Image 2] 的条不显示了", "不是这个原因 是 的条不显示了"],
    ["[Image 1] 我其实指的是History的页面卡片", "我其实指的是History的页面卡片"],
    ["看这段 [Pasted ~42 lines] 哪里错了", "看这段 哪里错了"],
    ["这个图标 [SVG: logo.svg] 太大", "这个图标 太大"],
  ])("omits attachment placeholders from %s", (text, expected) => {
    expect(typedText({ text })).toBe(expected)
  })

  test.each(["[Image 1]", "[Image 1] [Image 2]", "[Pasted ~3 lines]", "[Image 1] 好"])(
    "skips a message that is only attachments or an approval around them: %s", text => {
      expect(typedText({ text })).toBeUndefined()
    },
  )
})

describe("model output", () => {
  test("parses the note and an optional reason", () => {
    const note = { en: "I've been there twice.", de: "„Ich war zweimal dort.“" }
    const lines = `EN: ${note.en}\nDE: ${note.de}`
    expect(parseNote(lines)).toEqual(note)
    expect(parseNote(`${lines}\nReason: Use the past participle after “have”.`)).toEqual({
      ...note, reason: "Use the past participle after “have”.",
    })
  })

  test("recognizes SKIP", () => expect(parseNote("\nSKIP\n")).toBeNull())

  test.each(["EN: Hello", "EN: Hello\nDE: Hallo", "EN: Hi\nDE: „Hallo“\nExtra"])(
    "rejects malformed output %s", output => expect(() => parseNote(output)).toThrow("Invalid language note"),
  )
})
