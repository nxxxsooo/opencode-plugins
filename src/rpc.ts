import { Rpc } from "@opencode/plugin/rpc"
import type { Note } from "./note.ts"

export interface SidebarState {
  pending: boolean
  notes: Note[]
}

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
          notes: {
            type: "array",
            items: {
              type: "object",
              properties: { en: { type: "string" }, de: { type: "string" }, reason: { type: "string" } },
              required: ["en", "de"],
              additionalProperties: false,
            },
          },
        },
        required: ["pending", "notes"],
        additionalProperties: false,
      },
    },
  },
  events: { updated: { schema: session } },
})
