import { Plugin } from "@opencode/plugin/tui"
import { RGBA, type ColorInput } from "@opentui/core"
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js"
import { LanguageRpc, type SidebarState } from "./rpc.ts"

const empty: SidebarState = { pending: false, notes: [] }

export interface LanguageColors {
  text: ColorInput
  muted: ColorInput
  en: RGBA
  de: RGBA
}

const child = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined

// The host builds colours with its own @opentui/core instance, so `instanceof RGBA` is unreliable.
function color(root: unknown, ...keys: string[]): RGBA | undefined {
  let current = root
  for (const key of keys) current = child(current, key)
  const { r, g, b } = (current ?? {}) as { r?: unknown; g?: unknown; b?: unknown }
  return typeof r === "number" && typeof g === "number" && typeof b === "number" ? current as RGBA : undefined
}

export function languageColors(hostTheme: unknown): LanguageColors {
  const text = child(hostTheme, "text")
  const base = color(text, "base") ?? color(text, "default") ?? RGBA.fromHex("#f8f8f2")
  return {
    text: base,
    muted: color(text, "muted") ?? color(text, "subdued") ?? base,
    en: color(text, "action", "primary", "base") ?? color(text, "status", "running") ?? RGBA.fromHex("#8be9fd"),
    de: color(text, "feedback", "warning", "base") ?? color(text, "feedback", "warning", "default") ?? RGBA.fromHex("#ffb86c"),
  }
}

function onBadge(bg: RGBA): string {
  const linear = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  const luminance = 0.2126 * linear(bg.r) + 0.7152 * linear(bg.g) + 0.0722 * linear(bg.b)
  return luminance < 0.179 ? "#ffffff" : "#000000"
}

function Line(props: { label: string; tone: RGBA; body: string; fg: ColorInput; filled: boolean; gap: number }) {
  return (
    <box width="100%" flexDirection="row" marginTop={props.gap}>
      <Show when={props.filled} fallback={<text fg={props.tone} flexShrink={0}><b>{` ${props.label} `}</b></text>}>
        <text fg={onBadge(props.tone)} bg={props.tone} flexShrink={0}><b>{` ${props.label} `}</b></text>
      </Show>
      <text fg={props.fg} flexGrow={1} flexShrink={1} marginLeft={1} wrapMode="word">{props.body}</text>
    </box>
  )
}

export function LanguageSidebar(props: { state: SidebarState; colors: LanguageColors }) {
  const latest = () => props.state.notes[0]
  const earlier = () => props.state.notes.slice(1)
  return (
    <Show when={props.state.pending || props.state.notes.length > 0}>
      <box width="100%" flexDirection="column">
        <text fg={props.colors.text}><b>Language</b></text>
        <Show when={props.state.pending}>
          <text fg={props.colors.muted}>Generating…</text>
        </Show>
        <Show when={latest()}>
          {note => (
            <box width="100%" flexDirection="column" marginTop={1}>
              <Line label="EN" tone={props.colors.en} body={note().en} fg={props.colors.text} filled gap={0} />
              <Line label="DE" tone={props.colors.de} body={note().de} fg={props.colors.text} filled gap={1} />
              <Show when={note().reason}>
                <text width="100%" fg={props.colors.muted} marginTop={1} wrapMode="word"><i>{note().reason}</i></text>
              </Show>
            </box>
          )}
        </Show>
        <Show when={earlier().length > 0}>
          <text fg={props.colors.muted} marginTop={1}>── Earlier ──</text>
          <For each={earlier()}>
            {(note, index) => (
              <box width="100%" flexDirection="column" marginTop={index() ? 1 : 0}>
                <Line label="EN" tone={props.colors.en} body={note.en} fg={props.colors.muted} filled={false} gap={0} />
                <Line label="DE" tone={props.colors.de} body={note.de} fg={props.colors.muted} filled={false} gap={0} />
              </box>
            )}
          </For>
        </Show>
      </box>
    </Show>
  )
}

function SessionLanguage(props: { sessionID: string; context: Plugin.Context }) {
  const [state, setState] = createSignal(empty)
  createEffect(() => {
    const { context, sessionID } = props
    const rpc = context.client.rpc(LanguageRpc)
    let request: AbortController | undefined
    function refresh() {
      request?.abort()
      const current = request = new AbortController()
      void rpc.get({ sessionID }, {
        location: context.data.session.get(sessionID)?.location ?? context.location ?? context.data.location.default(),
        signal: AbortSignal.any([current.signal, AbortSignal.timeout(5000)]),
      }).then(result => {
        if (!current.signal.aborted) setState(result as SidebarState)
      }).catch(() => {})
    }
    setState(empty)
    const unsubscribe = rpc.events.on("updated", event => {
      if ((event.data as { sessionID: string }).sessionID === sessionID) refresh()
    })
    refresh()
    onCleanup(() => {
      unsubscribe()
      request?.abort()
    })
  })
  return <LanguageSidebar state={state()} colors={languageColors(props.context.theme)} />
}

export default Plugin.define({
  id: "opencode-langbar",
  setup(context) {
    return context.ui.slot({
      prepend: "sidebar.content",
      render: input => <SessionLanguage sessionID={input.sessionID} context={context} />,
    })
  },
})
