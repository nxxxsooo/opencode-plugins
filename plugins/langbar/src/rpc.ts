import { Rpc } from "@opencode/plugin/rpc"
import { PAUSING_LIMIT, PRONUNCIATION_LIMIT } from "./speech.ts"
import type { SidebarNote } from "./store.ts"

export interface SidebarState {
  pending: boolean
  listening?: boolean
  error?: string
  speechModel?: string
  notes: SidebarNote[]
  historyCount: number
  typed?: { time: string; text: string }
}

const noteProperties = {
  translations: {
    type: "array",
    minItems: 1,
    maxItems: 2,
    items: {
      type: "object",
      properties: { language: { type: "string" }, text: { type: "string" } },
      required: ["language", "text"],
      additionalProperties: false,
    },
  },
  reason: { type: "string" },
  source: { type: "string" },
  language: { type: "string" },
  correction: { type: "string" },
} as const

const text = { type: "string" } as const
const points = <Keys extends readonly string[]>(keys: Keys, maxItems: number) => ({
  type: "array",
  maxItems,
  items: {
    type: "object",
    properties: Object.fromEntries(keys.map(key => [key, text])),
    required: keys,
    additionalProperties: false,
  },
}) as const

const record = <Keys extends readonly string[]>(keys: Keys) => ({
  type: "object",
  properties: Object.fromEntries(keys.map(key => [key, text])),
  required: keys,
  additionalProperties: false,
}) as const

const speechProperties = {
  kind: { type: "string", enum: ["speech"] },
  file: text,
  overall: text,
  strength: text,
  pausing: points(["at", "phrase", "heard", "aim"], PAUSING_LIMIT),
  pronunciation: points(["at", "word", "phrase", "heard", "aim"], PRONUNCIATION_LIMIT),
  practice: text,
} as const
const speechRequired = ["kind", "file", "overall", "strength", "pausing", "pronunciation", "practice"] as const

const entryProperties = { time: text, sessionID: text, title: text, directory: text } as const
const entryRequired = ["time", "sessionID", "title", "directory"] as const

const session = {
  type: "object",
  properties: { sessionID: { type: "string" } },
  required: ["sessionID"],
  additionalProperties: false,
} as const

export const LanguageRpc = Rpc.define({
  id: "opencode-langbar",
  methods: {
    get: {
      errors: {},
      input: session,
      output: {
        type: "object",
        properties: {
          pending: { type: "boolean" },
          listening: { type: "boolean" },
          error: text,
          speechModel: text,
          historyCount: { type: "integer" },
          typed: record(["time", "text"]),
          notes: {
            type: "array",
            items: {
              anyOf: [
                { type: "object", properties: noteProperties, required: ["translations"], additionalProperties: false },
                { type: "object", properties: speechProperties, required: speechRequired, additionalProperties: false },
              ],
            },
          },
        },
        required: ["pending", "notes", "historyCount"],
        additionalProperties: false,
      },
    },
    speak: {
      errors: {},
      input: {
        type: "object",
        properties: { sessionID: text, path: text },
        required: ["sessionID", "path"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { file: text, error: text },
        additionalProperties: false,
      },
    },
    history: {
      errors: {},
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          entries: {
            type: "array",
            maxItems: 500,
            items: {
              anyOf: [
                {
                  type: "object",
                  properties: { ...noteProperties, ...entryProperties },
                  required: [...entryRequired, "translations"],
                  additionalProperties: false,
                },
                {
                  type: "object",
                  properties: { ...speechProperties, ...entryProperties },
                  required: [...entryRequired, ...speechRequired],
                  additionalProperties: false,
                },
              ],
            },
          },
        },
        required: ["entries"],
        additionalProperties: false,
      },
    },
    analyze: {
      errors: {},
      input: {
        type: "object",
        properties: { sessionID: text, time: text },
        required: ["sessionID", "time"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          analysis: {
            type: "object",
            properties: {
              tidy: text,
              grammar: { type: "array", items: record(["pattern", "explanation"]) },
              vocabulary: { type: "array", items: record(["term", "meaning", "example"]) },
              expression: { type: "array", items: record(["instead", "phrase", "use"]) },
            },
            required: ["grammar", "vocabulary", "expression"],
            additionalProperties: false,
          },
          error: text,
        },
        additionalProperties: false,
      },
    },
  },
  events: { updated: { schema: session } },
})
