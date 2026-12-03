import { Plugin } from "@opencode/plugin/tui";
import { basename, dirname, relative } from "node:path";
import type { FileEntry } from "./collect.ts";
import { loadFiles, type Scope } from "./load.ts";
import { copyFile, copyText, openFile, quickLook, revealFile } from "./mac.ts";

function clock(time: number): string {
  const date = new Date(time);
  const today = new Date();
  const hhmm = date.toTimeString().slice(0, 5);
  if (date.toDateString() === today.toDateString()) return hhmm;
  return `${date.getMonth() + 1}/${date.getDate()} ${hhmm}`;
}

function fileItPrompt(path: string, instruction: string): string {
  return instruction.includes("{path}") ? instruction.replaceAll("{path}", () => path) : `${instruction}\n\nFile: ${path}`;
}

export default Plugin.define({
  id: "mj.files",
  setup(context) {
    const options = {
      sessions: typeof context.options.sessions === "number" ? context.options.sessions : 30,
      days: typeof context.options.days === "number" ? context.options.days : 14,
      filingInstruction: typeof context.options.filingInstruction === "string" && context.options.filingInstruction.trim()
        ? context.options.filingInstruction
        : "File `{path}` in the appropriate project directory. Update any references and tell me where it went.",
    };

    const show = async () => {
      const route = context.ui.router.current();
      const sessionID = route.type === "session" ? route.sessionID : undefined;
      const session = sessionID ? context.data.session.get(sessionID) : undefined;
      const location = session?.location ?? context.location ?? context.data.location.default();
      const scope: Scope = session ? { project: session.projectID } : { directory: location.directory };
      const root = location.directory;

      let files: FileEntry[];
      try {
        files = await loadFiles(context.client, scope, options);
      } catch (error) {
        context.ui.toast.show({ title: "AI files", message: String(error), variant: "error" });
        return;
      }
      if (files.length === 0) {
        context.ui.toast.show({ title: "AI files", message: `No files from sessions in the last ${options.days} days.` });
        return;
      }

      const done = (message: string) => context.ui.toast.show({ message, variant: "success", duration: 2000 });
      const fail = (error: unknown) => context.ui.toast.show({ title: "AI files", message: String(error), variant: "error" });
      const where = (path: string) => {
        const rel = relative(root, dirname(path));
        return rel && !rel.startsWith("..") ? rel : rel === "" ? "." : context.ui.format.path(dirname(path));
      };

      const sessionOf = new Map(files.map((file) => [file.path, file.sessionTitle]));
      const picking = context.ui.dialog.select<string>({
        title: `AI files · ${files.length}`,
        placeholder: "Search name, folder or session",
        options: files.map((file) => ({
          title: `${file.inside ? "" : "↗ "}${basename(file.path)}`,
          value: file.path,
          description: `${where(file.path)} · ${clock(file.time)}`,
        })),
        search: (query, items) => {
          const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
          return items.filter((item) => {
            const haystack = `${item.value} ${sessionOf.get(item.value) ?? ""}`.toLowerCase();
            return terms.every((term) => haystack.includes(term));
          });
        },
        actions: [
          { bind: "ctrl+o", title: "Reveal", onTrigger: (path) => void revealFile(path).catch(fail) },
          { bind: "space", title: "Quick Look", onTrigger: (path) => quickLook(path) },
          { bind: "ctrl+y", title: "Copy path", onTrigger: (path) => void copyText(path).then(() => done("Path copied")).catch(fail) },
          { bind: "alt+y", title: "Copy file", onTrigger: (path) => void copyFile(path).then(() => done("File copied")).catch(fail) },
          ...(sessionID
            ? [
                {
                  bind: "ctrl+s",
                  title: "File it",
                  side: "right" as const,
                  onTrigger: (path: string) => {
                    context.ui.dialog.clear();
                    void context.client.session.prompt({ sessionID, text: fileItPrompt(path, options.filingInstruction) }).catch(fail);
                  },
                },
              ]
            : []),
        ],
      });
      context.ui.dialog.set({ size: "xlarge" });
      const picked = await picking;
      if (picked) await openFile(picked).catch(fail);
    };

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "files.show",
          title: "AI files",
          group: "Files",
          bind: "<leader>f",
          palette: true,
          slash: { name: "files" },
          run: () => void show(),
        },
      ],
      bindings: ["files.show"],
    }));
  },
});
