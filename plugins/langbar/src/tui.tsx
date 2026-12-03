import { Plugin } from "@opencode/plugin/tui"
import { RGBA, type ColorInput, type ScrollBoxRenderable } from "@opentui/core"
import { Show, createEffect, createSignal, onCleanup } from "solid-js"
import type { HistoryEntry } from "./history.ts"
import type { Note } from "./note.ts"
import { LanguageRpc, type SidebarState } from "./rpc.ts"

const empty: SidebarState = { pending: false, notes: [], historyCount: 0 }

export interface LanguageColors {
  text: ColorInput
  muted: ColorInput
  first: RGBA
  second: RGBA
  card?: RGBA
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
    first: color(text, "action", "primary", "base") ?? color(text, "status", "running") ?? RGBA.fromHex("#8be9fd"),
    second: color(text, "feedback", "warning", "base") ?? color(text, "feedback", "warning", "default") ?? RGBA.fromHex("#ffb86c"),
    // The sidebar sits on background.raised.base; host sidebar cards use the next step up.
    card: color(hostTheme, "background", "raised", "high"),
  }
}

function onBadge(bg: RGBA): string {
  const linear = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  const luminance = 0.2126 * linear(bg.r) + 0.7152 * linear(bg.g) + 0.0722 * linear(bg.b)
  return luminance < 0.179 ? "#ffffff" : "#000000"
}

function Line(props: { label: string; tone: RGBA; body: string; fg: ColorInput; gap: number }) {
  return (
    <box width="100%" flexDirection="row" marginTop={props.gap}>
      <text fg={onBadge(props.tone)} bg={props.tone} flexShrink={0}><b>{` ${props.label} `}</b></text>
      <text fg={props.fg} flexGrow={1} flexShrink={1} marginLeft={1} wrapMode="word">{props.body}</text>
    </box>
  )
}

// The history detail shows the note as a raised card; the sidebar keeps it flat on the panel.
function NoteLines(props: { note: Note; colors: LanguageColors; card?: boolean }) {
  const pad = () => props.card ? 1 : 0
  return (
    <box width="100%" flexDirection="column" marginTop={1} backgroundColor={props.card ? props.colors.card : undefined}
      paddingTop={pad()} paddingBottom={pad()} paddingLeft={pad() * 2} paddingRight={pad() * 2}>
      <Line label={props.note.translations[0].language.toUpperCase()} tone={props.colors.first} body={props.note.translations[0].text} fg={props.colors.text} gap={0} />
      <Line label={props.note.translations[1].language.toUpperCase()} tone={props.colors.second} body={props.note.translations[1].text} fg={props.colors.text} gap={1} />
      <Show when={props.note.reason}>
        <text width="100%" fg={props.colors.muted} marginTop={1} wrapMode="word"><i>{props.note.reason}</i></text>
      </Show>
    </box>
  )
}

export function LanguageSidebar(props: { state: SidebarState; colors: LanguageColors; openHistory: () => void }) {
  const latest = () => props.state.notes[0]
  return (
    <Show when={props.state.pending || !!latest() || props.state.historyCount > 0}>
      <box width="100%" flexDirection="column">
        <text fg={props.colors.text}><b>Language</b></text>
        <Show when={props.state.pending}>
          <text fg={props.colors.muted}>Generating…</text>
        </Show>
        <Show when={latest()}>
          {note => <NoteLines note={note()} colors={props.colors} />}
        </Show>
        <box marginTop={1} onMouseDown={event => { event.stopPropagation(); props.openHistory() }}>
          <text fg={props.colors.muted}>History ({props.state.historyCount})</text>
        </box>
      </box>
    </Show>
  )
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export function truncateLine(text: string, width: number): string {
  const single = text.replace(/\s+/g, " ").trim()
  if (width <= 0) return ""
  if (Bun.stringWidth(single) <= width) return single
  let result = ""
  let remaining = width - Bun.stringWidth("…")
  for (const { segment } of graphemes.segment(single)) {
    remaining -= Bun.stringWidth(segment)
    if (remaining < 0) break
    result += segment
  }
  return result.trimEnd() + "…"
}

export function historyRows(entries: readonly HistoryEntry[], columns: number) {
  // OpenCode 2.4 uses a 116-column xlarge dialog, with row padding and a 61-cell title cap.
  const width = Math.max(1, Math.min(116, columns) - 14)
  return entries.map((entry, value) => {
    const date = entry.time.slice(0, 16).replace("T", " ")
    const description = truncateLine(`${date} · ${entry.title || entry.sessionID}`, Math.min(42, Math.floor(width * 0.6)))
    return {
      value,
      title: truncateLine(entry.translations[0].text, Math.min(61, width - Bun.stringWidth(description) - 1)),
      description,
    }
  })
}

// Matches the host DialogLayout: 3-cell side inset, one blank row between sections and at the bottom.
const DIALOG_INSET = 3

export function HistoryDetail(props: { entry: HistoryEntry; colors: LanguageColors; maxHeight: number }) {
  const entry = props.entry
  const where = [entry.title || entry.sessionID, entry.directory].filter(Boolean).join(" · ")
  // A scrollbox fills its max height, so size it to the content the way the host select dialog does.
  const [rows, setRows] = createSignal(1)
  const track = (scroll: ScrollBoxRenderable) => {
    const update = () => setRows(Math.max(1, scroll.content.height))
    scroll.content.on("resize", update)
    update()
  }
  return (
    <box width="100%" flexDirection="column" paddingLeft={DIALOG_INSET} paddingRight={DIALOG_INSET} paddingBottom={1} gap={1}>
      <box flexDirection="column">
        <text fg={props.colors.text}><b>Language note</b></text>
        <text fg={props.colors.muted} wrapMode="word">{entry.time.slice(0, 16).replace("T", " ")} · {where}</text>
      </box>
      <scrollbox focused ref={track} height={Math.min(rows(), props.maxHeight)}>
        <box flexDirection="column" width="100%">
          <text fg={props.colors.text}><b>What you typed</b></text>
          <text fg={props.colors.text} wrapMode="word">{entry.source ?? "Not recorded for this note."}</text>
          <NoteLines note={entry} colors={props.colors} card />
        </box>
      </scrollbox>
      <text fg={props.colors.muted}>esc back</text>
    </box>
  )
}

function showHistory(context: Plugin.Context) {
  let opened = false
  return async () => {
    if (opened) return
    opened = true
    const measure = () => ({ width: context.renderer.width, height: context.renderer.height })
    const [size, setSize] = createSignal(measure())
    const resize = () => setSize(measure())
    context.renderer.on("resize", resize)
    try {
      const route = context.ui.router.current()
      const session = route.type === "session" ? context.data.session.get(route.sessionID) : undefined
      const location = session?.location ?? context.location ?? context.data.location.default()
      const { entries } = await context.client.rpc(LanguageRpc).history({}, {
        location, signal: AbortSignal.timeout(5000),
      }) as { entries: HistoryEntry[] }
      let current: number | undefined
      while (true) {
        const picking = context.ui.dialog.select<number>({
          title: "Language history",
          placeholder: "Search source or translations",
          current,
          get options() { return historyRows(entries, size().width) },
          search: (query, items) => {
            const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
            return items.filter(({ value }) => {
              const entry = entries[value]!
              const text = [entry.source, ...entry.translations.map(item => item.text)].join(" ").toLowerCase()
              return terms.every(term => text.includes(term))
            })
          },
        })
        context.ui.dialog.set({ size: "xlarge" })
        current = await picking
        const entry = current === undefined ? undefined : entries[current]
        if (!entry) return
        const colors = languageColors(context.theme)
        await new Promise<void>(resolve => {
          context.ui.dialog.show(() => (
            <HistoryDetail entry={entry} colors={colors} maxHeight={Math.max(1, size().height - 14)} />
          ), resolve)
          context.ui.dialog.set({ size: "xlarge" })
        })
      }
    } catch {
      context.ui.toast.show({ title: "Language history", message: "Could not load history.", variant: "error" })
    } finally {
      context.renderer.off("resize", resize)
      opened = false
    }
  }
}

function SessionLanguage(props: { sessionID: string; context: Plugin.Context; openHistory: () => void }) {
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
    const unsubscribe = rpc.events.on("updated", refresh)
    refresh()
    onCleanup(() => {
      unsubscribe()
      request?.abort()
    })
  })
  return <LanguageSidebar state={state()} colors={languageColors(props.context.theme)} openHistory={props.openHistory} />
}

export default Plugin.define({
  id: "opencode-langbar",
  setup(context) {
    const openHistory = showHistory(context)
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "langbar.history",
        title: "Language history",
        bind: "<leader>h",
        palette: true,
        slash: { name: "language" },
        run: () => void openHistory(),
      }],
      bindings: ["langbar.history"],
    }))
    return context.ui.slot({
      prepend: "sidebar.content",
      render: input => <SessionLanguage sessionID={input.sessionID} context={context} openHistory={openHistory} />,
    })
  },
})
