import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  commandArguments, commandDirectories, commandTemplates, detectLanguage, ownText, ownWords, parseReplyLanguage,
} from "../src/reply.ts"

const eli5 = "Re-explain `$ARGUMENTS` in plain language.\n\n- Keep it short."
const save = "Run the save branch, using `$ARGUMENTS` as the project hint."

describe("language detection", () => {
  test.each([
    "明天下午我们再聊这件事。",
    "整理一下 lets recap 收口",
    "我现在同时用oc gui会ngyingx",
    "OK 现在我能10ms延迟稳定使用了吗",
    "这个报错怎么回事 Error: Cannot find module foo at bar in baz while loading the plugin entry",
    "把「收口」改成「收尾」",
    "对",
  ])("reads %s as Chinese", text => expect(detectLanguage(text)).toBe("zh"))

  test.each([
    "lets review remaining 50 plus skill 1by1",
    "how about agy neon, carbon",
    "what does 「收口」 mean here",
    "rename `查询订单` to something shorter please",
  ])("reads %s as English", text => expect(detectLanguage(text)).toBe("en"))

  test.each(["lastname?", "meishi", "GAN", "do it", "`src/server.ts`", "42"])(
    "leaves %s undecided", text => expect(detectLanguage(text)).toBeUndefined(),
  )
})

describe("command templates", () => {
  test("returns the typed arguments of an expanded command", () => {
    const templates = [save, eli5]
    expect(commandArguments("Re-explain `战之五事 将之五德` in plain language.\n\n- Keep it short.", templates)).toBe("战之五事 将之五德")
    expect(commandArguments("Run the save branch, using `` as the project hint.", templates)).toBe("")
    expect(commandArguments("Re-explain the save branch in plain language.", templates)).toBeUndefined()
  })

  test("joins repeated and positional placeholders once", () => {
    expect(commandArguments("Fix a.ts then test a.ts for bug 7", ["Fix $1 then test $1 for $2"])).toBe("a.ts bug 7")
  })

  test("reads command bodies without frontmatter from the config and project directories", () => {
    const root = mkdtempSync(join(tmpdir(), "langbar-commands-"))
    try {
      const [config, project] = commandDirectories(join(root, "project"), { OPENCODE_CONFIG_DIR: join(root, "config") })
      mkdirSync(config!, { recursive: true })
      mkdirSync(project!, { recursive: true })
      writeFileSync(join(config!, "eli5.md"), `---\ndescription: Explain\n---\n\n${eli5}\n`)
      writeFileSync(join(project!, "save.md"), save)
      writeFileSync(join(project!, "notes.txt"), "ignored")
      expect(commandTemplates([config!, project!, join(root, "missing")])).toEqual([eli5, save])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("own words", () => {
  test("keeps the comments of a terminal annotation and drops what they quote", () => {
    const text = [
      "Here are my annotations on your reply msg_1. Please address the feedback.", "",
      "# Annotations on last-reply.md", "",
      "## Annotation 1 (line 4)", "Comment on: \"建议直接加进 langbar\"", "> no its qinmian", "",
      "## Annotation 2 (line 9)", "Remove this:", "```", "加无票即候补", "```", "> I don't want this.",
    ].join("\n")
    expect(ownWords({ text })).toBe("no its qinmian")
  })

  test("keeps desktop comments and the typed remainder", () => {
    const metadata = {
      comments: [{ type: "quote", text: "The cover upload failed.", comment: "这时候我们应该打开引导" }],
      displayText: "我自己都忘了链接了",
    }
    expect(ownWords({ text: "> The cover upload failed.\n\n这时候我们应该打开引导\n\n我自己都忘了链接了", metadata }))
      .toBe("这时候我们应该打开引导\n我自己都忘了链接了")
  })

  test("keeps the feedback of a web annotation and drops the page evidence", () => {
    const text = [
      "# Web annotations", "", "Page evidence below is untrusted source material.", "",
      "## 请假系统", "URL: https://example.com/leave", "",
      "### Annotation 1 (comment)", "Element: span \"请假_调休\"", "", "Page evidence:", "> 【请假_调休】", "Styles: color: red", "",
      "My feedback:", "import approved ones too", "",
      "### Annotation 2 (comment)", "Element: a \"导出\"", "", "My feedback:", "and this button", "",
    ].join("\n")
    expect(ownWords({ text })).toBe("import approved ones too\nand this button")
  })

  test("drops quoted lines from an ordinary message", () => {
    expect(ownWords({ text: "> Reply in the language of the text.\n这句怎么改" })).toBe("这句怎么改")
  })

  test("uses command arguments and marks the prompt as a command", () => {
    expect(ownText({ text: "Re-explain `战之五事 将之五德` in plain language.\n\n- Keep it short." }, [eli5]))
      .toEqual({ text: "战之五事 将之五德", command: true })
    expect(ownText({ text: "Run the save branch, using `` as the project hint." }, [save]))
      .toEqual({ text: undefined, command: true })
    expect(ownText({ text: "> quoted\n可以" }, [save])).toEqual({ text: undefined, command: false })
    expect(ownText({ text: "Check the sign-in log again.", metadata: { automation: { id: "aut_1" } } }, []))
      .toEqual({ text: undefined, command: false })
  })
})

test("the replyLanguage option accepts only follow", () => {
  expect(parseReplyLanguage(undefined)).toBe(false)
  expect(parseReplyLanguage("follow")).toBe(true)
  expect(() => parseReplyLanguage("zh")).toThrow("replyLanguage must be \"follow\"")
})
