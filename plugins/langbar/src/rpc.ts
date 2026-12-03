import { Rpc } from "@opencode/plugin/rpc"
import type { Note } from "./note.ts"

export interface SidebarState {
  pending: boolean
  notes: Note[]
  historyCount: number
}

const noteProperties = { en: { type: "string" }, de: { type: "string" }, reason: { type: "string" } } as const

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
          historyCount: { type: "integer" },
          notes: {
            type: "array",
            items: {
              type: "object",
              properties: noteProperties,
              required: ["en", "de"],
              additionalProperties: false,
            },
          },
        },
        required: ["pending", "notes", "historyCount"],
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
              type: "object",
              properties: {
                ...noteProperties,
                time: { type: "string" },
                sessionID: { type: "string" },
                title: { type: "string" },
                directory: { type: "string" },
                source: { type: "string" },
              },
              required: ["time", "sessionID", "title", "directory", "en", "de"],
              additionalProperties: false,
            },
          },
        },
        required: ["entries"],
        additionalProperties: false,
      },
    },
  },
  events: { updated: { schema: session } },
})
