import { Rpc } from "@opencode/plugin/rpc"
import type { Note } from "./note.ts"

export interface SidebarState {
  pending: boolean
  notes: Note[]
  historyCount: number
}

const noteProperties = {
  translations: {
    type: "array",
    minItems: 2,
    maxItems: 2,
    items: {
      type: "object",
      properties: { language: { type: "string" }, text: { type: "string" } },
      required: ["language", "text"],
      additionalProperties: false,
    },
  },
  reason: { type: "string" },
} as const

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
              required: ["translations"],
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
              required: ["time", "sessionID", "title", "directory", "translations"],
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
