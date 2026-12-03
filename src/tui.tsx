import { Plugin } from "@opencode/plugin/tui"
import type { ColorInput } from "@opentui/core"
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js"
import { LanguageRpc, type SidebarState } from "./rpc.ts"

const empty: SidebarState = { pending: false, notes: [] }

export function LanguageSidebar(props: { state: SidebarState; text: ColorInput; muted: ColorInput }) {
  return (
    <Show when={props.state.pending || props.state.notes.length > 0}>
      <box width="100%" flexDirection="column">
        <text fg={props.text}><b>Language</b></text>
        <Show when={props.state.pending}>
          <text fg={props.muted}>Generating…</text>
        </Show>
        <For each={props.state.notes}>
          {(note, index) => (
            <box width="100%" flexDirection="column" marginTop={index() ? 1 : 0}>
              <text width="100%" fg={index() ? props.muted : props.text} wrapMode="word">EN: {note.en}</text>
              <text width="100%" fg={index() ? props.muted : props.text} wrapMode="word">DE: {note.de}</text>
              <Show when={note.reason}>
                <text width="100%" fg={props.muted} wrapMode="word">{note.reason}</text>
              </Show>
            </box>
          )}
        </For>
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
  return <LanguageSidebar state={state()} text={props.context.theme.text.base} muted={props.context.theme.text.muted} />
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
