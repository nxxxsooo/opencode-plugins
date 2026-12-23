import { Plugin } from "@opencode/plugin/tui"
import { RGBA, type BoxRenderable, type ColorInput, type ScrollBoxRenderable } from "@opentui/core"
import { basename } from "node:path"
import { For, Index, Show, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import {
  headline, languageLabel, languageTone, searchText, speechPoints, speechSummary,
} from "../gui/model.ts"
import type { HistoryEntry } from "./history.ts"
import type { Note } from "./note.ts"
import { LanguageRpc, type SidebarState } from "./rpc.ts"
import { parsePath, SPEECH_MODEL, type SpeechNote } from "./speech.ts"

export { searchText }

const empty: SidebarState = { pending: false, notes: [], historyCount: 0 }
// Each sidebar card folds to this many wrapped lines; the history detail shows everything.
const SIDEBAR_LINES = 4

export interface LanguageColors {
  text: ColorInput
  muted: ColorInput
  /** Badge tones: one per language, and a neutral one for the original. */
  accent: RGBA
  warning: RGBA
  success: RGBA
  neutral: RGBA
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
  const muted = color(text, "muted") ?? color(text, "subdued") ?? base
  return {
    text: base,
    muted,
    neutral: muted,
    success: color(text, "feedback", "success", "base") ?? color(text, "feedback", "success", "default") ?? RGBA.fromHex("#50fa7b"),
    accent: color(text, "action", "primary", "base") ?? color(text, "status", "running") ?? RGBA.fromHex("#8be9fd"),
    warning: color(text, "feedback", "warning", "base") ?? color(text, "feedback", "warning", "default") ?? RGBA.fromHex("#ffb86c"),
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

// Word-wraps the way the sidebar shows text, breaking words wider than the column by grapheme.
export function wrapWords(text: string, width: number): string[] {
  if (width <= 0) return [text]
  const lines: string[] = []
  for (const paragraph of text.split("\n")) {
    let line = ""
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word
      if (Bun.stringWidth(candidate) <= width) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      line = ""
      for (const { segment } of graphemes.segment(word)) {
        if (Bun.stringWidth(line + segment) > width) {
          lines.push(line)
          line = segment
        } else line += segment
      }
    }
    lines.push(line)
  }
  return lines
}

/** The first `limit` wrapped lines with an ellipsis on the last, or undefined when the text already fits. */
export function clampLines(text: string, width: number, limit: number): string | undefined {
  const lines = wrapWords(text, width)
  if (lines.length <= limit) return undefined
  // End on a whole word: append "…" when it fits, otherwise drop the line's last word first.
  const kept = lines[limit - 1]!
  const shorter = kept.replace(/\s+\S+$/, "")
  const last = Bun.stringWidth(`${kept}…`) <= width ? `${kept}…`
    : shorter !== kept ? `${shorter}…`
    : truncateLine(`${kept} ${lines[limit]}`, width)
  return [...lines.slice(0, limit - 1), last].join("\n")
}

// The sidebar folds a speaking note to the height of two folded translations.
function SpeechLines(props: { note: SpeechNote; colors: LanguageColors }) {
  let box: BoxRenderable | undefined
  const [width, setWidth] = createSignal(0)
  const [expanded, setExpanded] = createSignal(false)
  const full = createMemo(() => speechSummary(props.note))
  createEffect(on(full, () => setExpanded(false), { defer: true }))
  const clamped = createMemo(() => width() > 0 ? clampLines(full(), width(), SIDEBAR_LINES * 2) : undefined)
  return (
    <box ref={box} width="100%" flexDirection="column" marginTop={1} onSizeChange={() => { if (box) setWidth(box.width) }}>
      <box width="100%" flexDirection="row">
        <text fg={onBadge(props.colors.accent)} bg={props.colors.accent} flexShrink={0}><b>{" SPEAKING "}</b></text>
        <text fg={props.colors.muted} marginLeft={1} flexShrink={1} wrapMode="none">{truncateLine(props.note.file, Math.max(0, width() - 11))}</text>
      </box>
      <text width="100%" fg={props.colors.text} wrapMode="word">{expanded() ? full() : clamped() ?? full()}</text>
      <Show when={clamped() !== undefined}>
        <box marginTop={1} onMouseDown={event => { event.stopPropagation(); setExpanded(value => !value) }}>
          <text fg={props.colors.muted}>{expanded() ? "▴ Show less" : "▾ Show more"}</text>
        </box>
      </Show>
    </box>
  )
}

function SpeechDetail(props: { note: SpeechNote; colors: LanguageColors }) {
  const Heading = (heading: { title: string }) => <text fg={props.colors.accent} marginTop={1}><b>{heading.title}</b></text>
  const Body = (body: { text: string }) => <text width="100%" fg={props.colors.text} wrapMode="word">{body.text}</text>
  const Points = (list: { title: string; points: ReturnType<typeof speechPoints> }) => (
    <Show when={list.points.length}>
      <Heading title={list.title} />
      <For each={list.points}>
        {point => (
          <box width="100%" flexDirection="column">
            <Body text={`${point.at} ${point.label}`} />
            <box width="100%" flexDirection="column" paddingLeft={2}>
              <Body text={`Heard: ${point.heard}`} />
              <Body text={`Aim: ${point.aim}`} />
            </box>
          </box>
        )}
      </For>
    </Show>
  )
  const points = speechPoints(props.note)
  return (
    <box width="100%" flexDirection="column">
      <Body text={`File: ${props.note.file}`} />
      <Heading title="Overall" />
      <Body text={props.note.overall} />
      <Heading title="Strength" />
      <Body text={props.note.strength} />
      <Points title="Pausing and stress" points={points.slice(0, props.note.pausing.length)} />
      <Points title="Pronunciation" points={points.slice(props.note.pausing.length)} />
      <Show when={!points.length}>
        <text fg={props.colors.muted} marginTop={1}>Nothing clear to fix.</text>
      </Show>
      <Heading title="Practice" />
      <Body text={props.note.practice} />
    </box>
  )
}

// The history detail shows the note as a raised card; the sidebar keeps it flat on the panel
// and folds the original and each translation to `limit` lines behind a Show more / Show less toggle.
function NoteLines(props: { note: Note; colors: LanguageColors; card?: boolean; limit?: number }) {
  const pad = () => props.card ? 1 : 0
  let box: BoxRenderable | undefined
  const [width, setWidth] = createSignal(0)
  const [expanded, setExpanded] = createSignal(false)
  const cards = createMemo(() => [
    ...(props.note.source ? [{ label: "ORG", tone: props.colors.neutral, text: props.note.source }] : []),
    ...props.note.translations.map(item =>
      ({ label: languageLabel(item.language), tone: props.colors[languageTone(item.language)], text: item.text })),
  ])
  createEffect(on(() => cards().map(item => item.text).join("\n"), () => setExpanded(false), { defer: true }))
  const lines = createMemo(() => {
    // Badges share one width so the text column lines up.
    const badge = Math.max(...cards().map(item => Bun.stringWidth(item.label)))
    const column = width() - badge - 3
    return cards().map(item => ({
      ...item,
      label: item.label.padEnd(badge),
      clamped: props.limit && column > 0 ? clampLines(item.text, column, props.limit) : undefined,
    }))
  })
  const overflow = () => lines().some(line => line.clamped !== undefined)
  const indent = () => Bun.stringWidth(lines()[0]!.label) + 3
  return (
    <box ref={box} width="100%" flexDirection="column" marginTop={1} backgroundColor={props.card ? props.colors.card : undefined}
      paddingTop={pad()} paddingBottom={pad()} paddingLeft={pad() * 2} paddingRight={pad() * 2}
      onSizeChange={() => { if (box) setWidth(box.width - pad() * 4) }}>
      {/* Index keeps the rows mounted while their folded text follows the width. */}
      <Index each={lines()}>
        {(line, index) => (
          <box width="100%" flexDirection="column" marginTop={index ? 1 : 0}>
            <Line label={line().label} tone={line().tone} body={expanded() ? line().text : line().clamped ?? line().text} fg={props.colors.text} gap={0} />
            <Show when={index === 0 && props.note.source && props.note.correction}>
              <box width="100%" flexDirection="column" paddingLeft={indent()}>
                <text width="100%" fg={props.colors.success} wrapMode="word"><b>{`✓ ${props.note.correction}`}</b></text>
                <text width="100%" fg={props.colors.muted} wrapMode="word"><i>{props.note.reason}</i></text>
              </box>
            </Show>
          </box>
        )}
      </Index>
      <Show when={overflow()}>
        <box marginTop={1} onMouseDown={event => { event.stopPropagation(); setExpanded(value => !value) }}>
          <text fg={props.colors.muted}>{expanded() ? "▴ Show less" : "▾ Show more"}</text>
        </box>
      </Show>
      <Show when={props.note.reason && !props.note.correction}>
        <text width="100%" fg={props.colors.muted} marginTop={1} wrapMode="word"><i>{props.note.reason}</i></text>
      </Show>
    </box>
  )
}

export function LanguageSidebar(props: { state: SidebarState; colors: LanguageColors; openHistory: () => void }) {
  const latest = () => props.state.notes[0]
  const translation = () => {
    const note = latest()
    return note?.kind === "speech" ? undefined : note
  }
  const speech = () => {
    const note = latest()
    return note?.kind === "speech" ? note : undefined
  }
  return (
    <Show when={props.state.pending || props.state.listening || props.state.error || !!latest() || props.state.historyCount > 0}>
      <box width="100%" flexDirection="column">
        <text fg={props.colors.text}><b>Language</b></text>
        <Show when={props.state.pending}>
          <text fg={props.colors.muted}>Generating…</text>
        </Show>
        <Show when={props.state.listening}>
          <text fg={props.colors.muted}>Listening…</text>
        </Show>
        <Show when={props.state.error}>
          <text width="100%" fg={props.colors.warning} wrapMode="word">{props.state.error}</text>
        </Show>
        <Show when={translation()}>
          {note => <NoteLines note={note()} colors={props.colors} limit={SIDEBAR_LINES} />}
        </Show>
        <Show when={speech()}>
          {note => <SpeechLines note={note()} colors={props.colors} />}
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
      title: truncateLine(entry.kind === "speech" ? `♪ Speaking: ${entry.overall}` : headline(entry),
        Math.min(61, width - Bun.stringWidth(description) - 1)),
      description,
    }
  })
}

// Matches the host DialogLayout: 3-cell side inset, one blank row between sections and at the bottom.
const DIALOG_INSET = 3

export function SpeakDialog(props: { model: string; colors: LanguageColors; submit: (path: string) => void }) {
  const [value, setValue] = createSignal("")
  const file = () => {
    try {
      return basename(parsePath(value()))
    } catch {
      return undefined
    }
  }
  return (
    <box width="100%" flexDirection="column" paddingLeft={DIALOG_INSET} paddingRight={DIALOG_INSET} paddingBottom={1} gap={1}>
      <box flexDirection="column">
        <text fg={props.colors.text}><b>Speaking feedback</b></text>
        <text fg={props.colors.muted} wrapMode="word">Type or drag in the path of one recording: WAV, MP3, M4A or Ogg.</text>
      </box>
      <input focused placeholder="~/recordings/take.m4a" textColor={props.colors.text} focusedTextColor={props.colors.text}
        maxLength={4096} onInput={setValue} onSubmit={() => props.submit(value())} />
      <text fg={props.colors.text} wrapMode="word">
        {file() ? `Enter sends ${file()} to ${props.model}.` : `Enter sends the file to ${props.model}.`}
      </text>
      <text fg={props.colors.muted}>enter send · esc cancel</text>
    </box>
  )
}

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
        <text fg={props.colors.text}><b>{entry.kind === "speech" ? "Speaking note" : "Language note"}</b></text>
        <text fg={props.colors.muted} wrapMode="word">{entry.time.slice(0, 16).replace("T", " ")} · {where}</text>
      </box>
      <scrollbox focused ref={track} height={Math.min(rows(), props.maxHeight)}>
        <box flexDirection="column" width="100%">
          {entry.kind === "speech" ? <SpeechDetail note={entry} colors={props.colors} />
            : <NoteLines note={entry} colors={props.colors} card />}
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
          placeholder: "Search source, translations or speaking feedback",
          current,
          get options() { return historyRows(entries, size().width) },
          search: (query, items) => {
            const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
            return items.filter(({ value }) => {
              const text = searchText(entries[value]!)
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

function speak(context: Plugin.Context) {
  return async () => {
    const route = context.ui.router.current()
    const toast = (message: string, variant: "info" | "error" = "error") =>
      context.ui.toast.show({ title: "Speaking feedback", message, variant })
    if (route.type !== "session") return toast("Open a session first.")
    const { sessionID } = route
    const location = context.data.session.get(sessionID)?.location ?? context.location ?? context.data.location.default()
    const rpc = context.client.rpc(LanguageRpc)
    try {
      const { speechModel = SPEECH_MODEL } = await rpc.get({ sessionID }, { location, signal: AbortSignal.timeout(5000) }) as SidebarState
      const path = await new Promise<string | undefined>(resolve => {
        const submit = (value: string) => {
          if (!value.trim()) return
          resolve(value)
          context.ui.dialog.clear()
        }
        context.ui.dialog.show(() => (
          <SpeakDialog model={speechModel} colors={languageColors(context.theme)} submit={submit} />
        ), () => resolve(undefined))
      })
      if (!path) return
      const result = await rpc.speak({ sessionID, path }, { location, signal: AbortSignal.timeout(30_000) }) as { file?: string; error?: string }
      if (result.error) toast(result.error)
      else toast(`Listening to ${result.file}…`, "info")
    } catch {
      toast("Could not send the recording.")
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
    const openSpeak = speak(context)
    context.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "langbar.history",
        title: "Language history",
        bind: "<leader>h",
        palette: true,
        slash: { name: "language" },
        run: () => void openHistory(),
      }, {
        id: "langbar.speak",
        title: "Speaking feedback on a recording",
        palette: true,
        slash: { name: "speak" },
        run: () => void openSpeak(),
      }],
      bindings: ["langbar.history"],
    }))
    return context.ui.slot({
      prepend: "sidebar.content",
      render: input => <SessionLanguage sessionID={input.sessionID} context={context} openHistory={openHistory} />,
    })
  },
})
