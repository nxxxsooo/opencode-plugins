import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  ANALYSIS_EMPTY, analysisKey, analysisSections, typedOf, fileName, headline, languageLabel, languageTone, longOriginal, matching, quotePath, speechPoints, stamp, type AnalysisResult, type Entry, type Typed, type Note, type Speech, type State, type TranslationNote,
} from "./model"

const RPC = "opencode-langbar"
const AUDIO = ["wav", "mp3", "m4a", "ogg"]

type Tab = "latest" | "improve" | "speak" | "history"

interface Pane {
  sessionId: string
  directory: string
  tab: Tab
  state?: State
  error: string
  entries?: Entry[]
  open?: Entry
  /** An older message the Improve tab shows instead of the session's newest. */
  older?: Entry & TranslationNote
  /** A path from the file picker or a drop. A typed path lives in the editor. */
  picked: string
  typed: string
  sending: boolean
  sendError: string
  /** The original the user unfolded. */
  unfolded?: string
  request: number
}

export default plugin.defineWindow(ctx => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Sessions = ctx.GetService("Sessions")
  const Workspace = ctx.GetService("Workspace")
  const Layout = ctx.GetService("Layout")
  const changed = ctx.CreateSignal()
  const pathEditor = ctx.CreateEditor()
  const searchEditor = ctx.CreateEditor()
  const panes = new Map<string, Pane>()
  /** By message: empty while the request is open. */
  const analyses = new Map<string, AnalysisResult>()
  let shown: Pane | undefined
  let requestedTab: Tab | undefined

  const session = (sessionId: string) => Sessions.Get(sessionId)
  const primary = (sessionId: string) => !session(sessionId)?.parentId

  /** True when a path picked on this computer means the same file to the server. */
  function sameMachine(sessionId: string) {
    return Servers.Endpoint(session(sessionId)?.serverId)?.sameMachine ?? Server.IsLocal()
  }

  async function call<T>(pane: Pane, method: string, input: object, timeout = 30): Promise<T> {
    const response = await Server.RpcAsync(RPC, method, input, {
      directory: pane.directory, server: session(pane.sessionId)?.serverId, timeout,
    })
    if (!response.ok) throw new Error(response.error || `HTTP ${response.status}`)
    return response.json.output as T
  }

  async function refresh(pane: Pane) {
    const request = ++pane.request
    try {
      const state = await call<State>(pane, "get", { sessionID: pane.sessionId })
      const entries = pane.tab === "history" ? (await call<{ entries: Entry[] }>(pane, "history", {})).entries : pane.entries
      if (request !== pane.request) return
      pane.state = state
      pane.entries = entries
      pane.error = ""
    } catch {
      if (request !== pane.request) return
      pane.error = "Could not reach the langbar plugin on this server."
    }
    changed.Fire()
  }

  function paneFor(sessionId: string, directory: string) {
    let pane = panes.get(sessionId)
    if (!pane) {
      pane = { sessionId, directory, tab: "latest", error: "", picked: "", typed: "", sending: false, sendError: "", request: 0 }
      panes.set(sessionId, pane)
      const added = pane
      task.defer(() => void refresh(added))
    }
    return pane
  }

  async function analyse(pane: Pane, message: Typed) {
    const key = analysisKey(message)
    if (analyses.has(key)) return
    analyses.set(key, {})
    changed.Fire()
    try {
      const { sessionID, time } = message
      analyses.set(key, await call<AnalysisResult>(pane, "analyze", { sessionID, time }, 130))
    } catch {
      analyses.set(key, { error: "Could not analyse this message." })
    }
    changed.Fire()
  }

  function show(tab: Tab, pane: Pane) {
    pane.tab = tab
    pane.open = undefined
    pane.older = undefined
    changed.Fire()
    void refresh(pane)
  }

  // The editors are shared by all sessions, so they follow the one on screen.
  function follow(pane: Pane) {
    if (shown === pane) return
    shown = pane
    pathEditor.SetText(pane.typed)
    searchEditor.SetText("")
  }

  pathEditor.Changed.Connect(text => {
    if (!shown || shown.typed === text) return
    shown.typed = text
    if (text) shown.picked = ""
    shown.sendError = ""
    changed.Fire()
  })
  searchEditor.Changed.Connect(() => changed.Fire())

  Server.OnEvent<{ sessionID?: string }>(`rpc.${RPC}.`, { allServers: true }).Connect(event => {
    const pane = panes.get(event.data?.sessionID ?? "")
    if (pane) void refresh(pane)
  })
  const refreshAll = () => { for (const pane of panes.values()) void refresh(pane) }
  Server.Connected.Connect(up => { if (up) refreshAll() })
  // The server half may still be loading, or have just reloaded.
  Server.OnEvent("plugin.updated", { allServers: true }).Connect(refreshAll)

  function select(pane: Pane, path: string) {
    pane.picked = path
    pane.typed = ""
    pane.sendError = ""
    pathEditor.SetText("")
    changed.Fire()
  }

  async function choose(pane: Pane) {
    const paths = await Workspace.PickFileAsync({ title: "Choose one recording", extensions: AUDIO })
    if (paths?.[0]) select(pane, paths[0])
  }

  async function send(pane: Pane) {
    const path = pane.picked ? quotePath(pane.picked) : pane.typed
    if (!path.trim() || pane.sending) return
    pane.sending = true
    pane.sendError = ""
    changed.Fire()
    try {
      const result = await call<{ file?: string; error?: string }>(pane, "speak", { sessionID: pane.sessionId, path })
      if (result.error) pane.sendError = result.error
      else {
        select(pane, "")
        pane.tab = "latest"
      }
    } catch {
      pane.sendError = "Could not send the recording."
    }
    pane.sending = false
    changed.Fire()
    void refresh(pane)
  }

  const text = (value: string, props: UiTextProps = {}) =>
    ui.text(value, { wrap: true, selectable: true, color: "text-base", size: 13, lineHeight: 19, ...props })
  const quiet = (value: string) => text(value, { color: "text-weak", size: 12 })
  const heading = (value: string) => text(value, { color: "text-strong", weight: "semibold" })
  const card = (children: (UiNode | null | false)[]) =>
    ui.col({ w: "full", pad: 12, gap: 6, radius: 8, fill: "surface-1", border: "border-weak", borderWidth: 1 }, children)
  const badge = (label: string, variant: "accent" | "warning" | "success" | "neutral", icon?: IconName) =>
    ui.row({ w: "full" }, [ui.badge({ text: label, variant, icon })])
  const busy = (label: string) =>
    ui.row({ gap: 8, align: "center", role: "status" }, [ui.loader({ size: 14 }), quiet(label)])
  const failure = (message: string) => text(message, { color: "status-danger", role: "alert" })

  function original(view: View, pane: Pane, note: Exclude<Note, Speech>, source: string) {
    const long = longOriginal(source)
    const open = pane.unfolded === source
    return card([
      badge("ORG", "neutral"),
      text(source, long && !open ? { maxLines: 6 } : {}),
      long ? ui.row({ w: "full" }, [ui.button({
        key: "unfold", text: open ? "Show less" : "Show more", variant: "ghost", size: "small",
        onPress: view.Handler(() => { pane.unfolded = open ? undefined : source; changed.Fire() }),
      })]) : null,
      note.correction ? ui.col({ w: "full", pad: 8, gap: 4, radius: 6, fill: "surface-2" }, [
        ui.row({ w: "full", gap: 6, align: "start" }, [
          ui.icon("check", { size: 14, color: "status-success", label: "Correction" }),
          text(note.correction, { weight: "semibold", color: "text-strong", grow: 1, shrink: true }),
        ]),
        note.reason ? quiet(note.reason) : null,
      ]) : null,
    ])
  }

  function translations(view: View, pane: Pane, note: Exclude<Note, Speech>) {
    return [
      note.source ? original(view, pane, note, note.source) : null,
      ...note.translations.map(item => card([
        badge(languageLabel(item.language), languageTone(item.language)),
        text(item.text),
      ])),
      note.reason && !note.correction ? quiet(note.reason) : null,
    ]
  }

  function speech(note: Speech) {
    const points = speechPoints(note)
    const section = (title: string, items: ReturnType<typeof speechPoints>) => items.length ? [
      heading(title),
      ...items.map(point => card([
        text(`${point.at}  ${point.label}`, { weight: "medium", color: "text-strong" }),
        text(`Heard: ${point.heard}`),
        text(`Aim: ${point.aim}`),
      ])),
    ] : []
    return [
      badge("Speaking", "accent", "waveform"),
      quiet(`File: ${note.file}`),
      text(note.overall, { size: 14 }),
      heading("Strength"),
      text(note.strength),
      ...section("Pausing and stress", points.slice(0, note.pausing.length)),
      ...section("Pronunciation", points.slice(note.pausing.length)),
      points.length ? null : quiet("Nothing clear to fix."),
      heading("Practice"),
      card([text(note.practice)]),
    ]
  }

  function latest(view: View, pane: Pane) {
    const state = pane.state!
    const note = state.notes[0]
    return [
      state.pending ? busy("Generating…") : null,
      state.listening ? busy("Listening…") : null,
      state.error ? failure(state.error) : null,
      ...(note ? note.kind === "speech" ? speech(note) : translations(view, pane, note) : []),
      !note && !state.pending && !state.listening ? quiet("No notes in this session yet.") : null,
    ]
  }

  function chooser(view: View, pane: Pane) {
    const local = sameMachine(pane.sessionId)
    const name = pane.picked ? fileName(pane.picked) : fileName(pane.typed, true)
    const model = pane.state!.speechModel ?? "the speech model"
    return [
      heading("Speaking feedback"),
      quiet("One recording: WAV, MP3, M4A or Ogg. Nothing is sent until you click Send."),
      local ? ui.frame({
        key: "drop", direction: "col", w: "full", pad: 16, gap: 8, align: "center", radius: 8,
        border: "border-base", borderWidth: 1, fill: "surface-1",
        onFileDrop: view.Handler(event => {
          const paths = event.paths ?? []
          if (paths.length === 1) return select(pane, paths[0]!)
          pane.sendError = "Drop one recording at a time."
          changed.Fire()
        }),
      }, [
        ui.icon("cloud-upload", { size: 20, color: "icon-weak" }),
        quiet("Drop a recording here"),
        ui.button({ key: "choose", text: "Choose recording…", icon: "folder", onPress: view.Handler(() => void choose(pane)) }),
      ]) : text("This server is on another computer. Enter the path of a recording on that server.", { color: "status-warning" }),
      quiet(local ? "Or enter its path" : "Path on the server"),
      ui.field({ key: "path", editor: pathEditor, placeholder: "~/recordings/take.m4a", w: "full" }),
      name ? card([
        ui.row({ gap: 8, align: "center", w: "full" }, [
          ui.icon("outline-wave-audio", { size: 16, color: "icon-base" }),
          text(name, { weight: "medium", color: "text-strong", grow: 1, shrink: true }),
        ]),
        quiet(`Will be sent to ${model}.`),
      ]) : quiet(`The file will be sent to ${model}.`),
      pane.sendError ? failure(pane.sendError) : null,
      ui.row({ gap: 8, w: "full" }, [
        ui.button({
          key: "send", text: "Send", variant: "primary", loading: pane.sending,
          disabled: !name || pane.sending || !!pane.state!.listening, onPress: view.Handler(() => void send(pane)),
        }),
        pane.picked || pane.typed ? ui.button({ key: "clear", text: "Clear", variant: "ghost", onPress: view.Handler(() => select(pane, "")) }) : null,
      ]),
      pane.state!.listening ? busy("Listening…") : null,
    ]
  }

  function improve(view: View, pane: Pane, active: boolean) {
    const newest = pane.state!.typed
    const message: Typed | undefined = pane.older ? typedOf(pane.older)
      : newest && { sessionID: pane.sessionId, ...newest }
    if (!message) return [pane.state!.pending ? busy("Generating…") : quiet("No typed message in this session yet.")]
    const key = analysisKey(message)
    const result = analyses.get(key)
    // Only a tab on screen asks for an analysis; a result is kept under its own message.
    if (active && !result) task.defer(() => void analyse(pane, message))
    const tidy = result?.analysis?.tidy
    const sections = result?.analysis ? analysisSections(result.analysis) : []
    return [
      pane.older ? ui.col({ w: "full", gap: 4 }, [
        quiet(`Older note: ${stamp(pane.older)} · ${pane.older.title || pane.older.sessionID}`),
        ui.row({ w: "full" }, [ui.button({
          key: "newest", text: "Latest message", icon: "arrow-left", variant: "ghost", size: "small",
          onPress: view.Handler(() => { pane.older = undefined; changed.Fire() }),
        })]),
      ]) : null,
      card([badge("ORG", "neutral"), text(message.text, { maxLines: 3 })]),
      !result?.analysis && !result?.error ? busy("Analysing…") : null,
      result?.error ? failure(result.error) : null,
      result?.error ? ui.row({ w: "full" }, [ui.button({
        key: "analyse-retry", text: "Retry", icon: "refresh", size: "small",
        onPress: view.Handler(() => { analyses.delete(key); void analyse(pane, message) }),
      })]) : null,
      result?.analysis && !sections.length && !tidy ? quiet(ANALYSIS_EMPTY) : null,
      tidy ? card([badge(languageLabel("zh"), languageTone("zh")), text(tidy)]) : null,
      ...sections.map(section => card([
        badge(section.title, "neutral"),
        ...section.points.map(point => ui.col({ w: "full", gap: 2, pt: 4 }, [
          text(point.head, { weight: "semibold", color: "text-strong" }),
          quiet(point.note),
          point.extra ? text(point.extra, { size: 12 }) : null,
        ])),
      ])),
    ]
  }

  function detail(view: View, pane: Pane, entry: Entry) {
    return [
      ui.row({ w: "full", gap: 8 }, [
        ui.button({
          key: "back", text: "History", icon: "arrow-left", variant: "ghost", size: "small",
          onPress: view.Handler(() => { pane.open = undefined; changed.Fire() }),
        }),
        entry.kind === "speech" ? null : ui.button({
          key: "improve", text: "Improve", size: "small",
          onPress: view.Handler(() => {
            const newest = pane.state?.typed
            const isNewest = newest && analysisKey({ sessionID: pane.sessionId, ...newest }) === analysisKey(entry)
            pane.older = isNewest ? undefined : entry
            pane.open = undefined
            pane.tab = "improve"
            changed.Fire()
          }),
        }),
      ]),
      quiet([stamp(entry), entry.title || entry.sessionID, entry.directory].filter(Boolean).join(" · ")),
      ...(entry.kind === "speech" ? speech(entry) : translations(view, pane, entry)),
    ]
  }

  function history(view: View, pane: Pane) {
    if (pane.open) return detail(view, pane, pane.open)
    if (!pane.entries) return [busy("Loading history…")]
    const found = matching(pane.entries, searchEditor.Text())
    return [
      ui.field({ key: "search", editor: searchEditor, placeholder: "Search source, translations or speaking feedback", icon: "magnifying-glass", clearable: true, w: "full" }),
      found.length ? null : quiet("No matching notes."),
      ...found.map((entry, i) => ui.col({
        key: `entry-${i}`, w: "full", px: 10, py: 8, gap: 2, radius: 6, hover: "surface-hover", press: "surface-press",
        cursor: "pointer", focusable: true, role: "button", label: headline(entry),
        onPress: view.Handler(() => { pane.open = entry; changed.Fire() }),
      }, [
        ui.row({ w: "full", gap: 6, align: "center" }, [
          entry.kind === "speech" ? ui.icon("waveform", { size: 14, color: "accent", label: "Speaking" }) : null,
          ui.text(headline(entry), { truncate: true, grow: 1, shrink: true, size: 13, color: "text-base" }),
        ]),
        ui.text(`${stamp(entry)} · ${entry.title || entry.sessionID}`, { truncate: true, size: 11, color: "text-weaker" }),
      ])),
    ]
  }

  ctx.AddPanel({
    id: "language",
    title: "Language",
    description: "Language notes and speaking feedback",
    icon: "speech-bubble",
    enabled: primary,
    mobile: { title: "Language", order: 60, kind: "menu", icon: "speech-bubble" },
    render: (view, props) => {
      const pane = paneFor(props.sessionId, props.directory)
      if (requestedTab) {
        const tab = requestedTab
        requestedTab = undefined
        task.defer(() => show(tab, pane))
      }
      task.defer(() => follow(pane))
      return view.Memo("panel", `${props.sessionId}:${props.active}:${changed.Version()}:${pathEditor.Version()}:${searchEditor.Version()}`, () => {
        const count = pane.state?.historyCount
        return ui.col({ w: "full", h: "full", pad: 16, gap: 12, scrollY: true, fill: "bg-base" }, [
          ui.tabs({
            key: "tabs",
            value: pane.tab,
            variant: "underline",
            items: [
              { id: "latest", label: "Latest" },
              { id: "improve", label: "Improve" },
              { id: "speak", label: "Speak" },
              { id: "history", label: count === undefined ? "History" : `History (${count})` },
            ],
            onChange: view.Handler(event => show(event.value as Tab, pane)),
          }),
          pane.error ? failure(pane.error) : null,
          pane.error ? ui.row({ w: "full" }, [ui.button({ key: "retry", text: "Retry", icon: "refresh", onPress: view.Handler(() => void refresh(pane)) })]) : null,
          ...(!pane.state ? [pane.error ? null : busy("Loading…")]
            : pane.tab === "latest" ? latest(view, pane)
            : pane.tab === "improve" ? improve(view, pane, props.active)
            : pane.tab === "speak" ? chooser(view, pane)
            : history(view, pane)),
        ])
      })
    },
  })

  function open(tab: Tab) {
    const routed = Sessions.Routed()
    if (!routed || routed.parentId) return
    const pane = panes.get(routed.id)
    if (pane) show(tab, pane)
    else requestedTab = tab
    Layout.OpenPanel("language")
  }

  const onPrimary = () => !Sessions.Routed()?.parentId
  ctx.AddCommand({
    id: "speak",
    title: "Speaking feedback on a recording",
    slash: { name: "speak" },
    requiresSession: true,
    enabled: onPrimary,
    run: () => open("speak"),
  })
  ctx.AddCommand({
    id: "history",
    title: "Language history",
    slash: { name: "language" },
    requiresSession: true,
    enabled: onPrimary,
    run: () => open("history"),
  })
})
