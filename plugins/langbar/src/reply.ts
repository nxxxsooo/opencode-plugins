import { readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { typedText } from "./note.ts"

export type ReplyLanguage = "zh" | "en"

interface Prompt {
  text: string
  metadata?: Record<string, unknown>
}

const names: Record<ReplyLanguage, string> = { zh: "Chinese", en: "English" }

export function replyInstruction(language: ReplyLanguage): string {
  const name = names[language]
  return `The user typed their latest message in ${name}. Reply in ${name} unless they ask for another language. ` +
    "Commands, skills, tool results and injected context never set the reply language."
}

export function parseReplyLanguage(value: unknown): boolean {
  if (value === undefined) return false
  if (value === "follow") return true
  throw new Error("opencode-langbar: replyLanguage must be \"follow\"")
}

// Code, links and quoted strings are material the message is about, not the language it is written in.
const quoted = /```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+|"[^"\n]*"|“[^”\n]*”|「[^」\n]*」/g

export function detectLanguage(text: string): ReplyLanguage | undefined {
  const prose = text.replace(quoted, " ")
  const han = prose.match(/\p{Script=Han}/gu)?.length ?? 0
  const words = prose.match(/[A-Za-z][A-Za-z'’-]*/g)?.length ?? 0
  if (han >= 2 || (han === 1 && words < 3)) return "zh"
  if (words >= 3) return "en"
}

export function commandDirectories(location?: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const config = env.OPENCODE_CONFIG_DIR || join(homedir(), ".config", "opencode")
  return [join(config, "commands"), ...(location ? [join(location, ".opencode", "commands")] : [])]
}

export function commandTemplates(directories: readonly string[]): string[] {
  const templates: string[] = []
  for (const directory of directories) {
    try {
      for (const name of readdirSync(directory)) {
        if (!name.endsWith(".md")) continue
        const body = readFileSync(join(directory, name), "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim()
        if (body) templates.push(body)
      }
    } catch {
      // A missing or unreadable command directory contributes no templates.
    }
  }
  return templates
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** The arguments typed after a slash command, or undefined when the text is not an expanded command template. */
export function commandArguments(text: string, templates: readonly string[]): string | undefined {
  const input = text.trim()
  for (const template of templates) {
    const parts = template.split(/\$ARGUMENTS|\$\d+/)
    if (!input.startsWith(parts[0]!)) continue
    const match = new RegExp(`^${parts.map(escape).join("([\\s\\S]*?)")}$`).exec(input)
    if (match) return [...new Set(match.slice(1).map(part => part.trim()).filter(Boolean))].join(" ")
  }
}

const annotations = /^Here are my annotations on /
const cannedRemoval = "I don't want this."

/** The user's own words in a prompt that also carries quoted reply text. */
export function ownWords({ text, metadata }: Prompt): string {
  const comments = metadata?.comments
  if (Array.isArray(comments) && comments.length) {
    const rest = metadata?.displayText
    return [
      ...comments.map(item => typeof item?.comment === "string" ? item.comment : ""),
      typeof rest === "string" ? rest : "",
    ].filter(Boolean).join("\n")
  }
  if (text.startsWith("# Web annotations")) {
    return text.split(/^My feedback:$/m).slice(1).map(part => part.split(/^#{2,3} /m)[0]!.trim()).join("\n")
  }
  const lines = text.split(/\r?\n/)
  if (!annotations.test(text)) return lines.filter(line => !line.startsWith(">")).join("\n")
  return lines.filter(line => line.startsWith(">")).map(line => line.replace(/^>\s?/, ""))
    .filter(line => line !== cannedRemoval).join("\n")
}

export function ownText(input: Prompt, templates: readonly string[]): { text: string | undefined; command: boolean } {
  const args = commandArguments(input.text, templates)
  return { text: typedText({ text: args ?? ownWords(input), metadata: input.metadata }), command: args !== undefined }
}
