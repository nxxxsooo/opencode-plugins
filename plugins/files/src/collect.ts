import { statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";

export type FileEntry = {
  readonly path: string;
  readonly time: number;
  readonly sessionID: string;
  readonly sessionTitle: string;
  /** False when the file lives outside the project directory the session ran in. */
  readonly inside: boolean;
};

export type SessionRef = {
  readonly id: string;
  readonly title?: string;
  readonly directory: string;
};

type Part = {
  readonly type?: string;
  readonly name?: string;
  readonly state?: { readonly status?: string; readonly input?: Record<string, unknown> };
};

export type AssistantMessage = {
  readonly time?: { readonly created?: number; readonly completed?: number };
  readonly snapshot?: { readonly files?: readonly string[] };
  readonly content?: readonly Part[];
};

const WRITE_TOOLS = new Set(["write", "edit", "multiedit"]);
const PATCH_TOOLS = new Set(["patch", "apply_patch"]);
const PATCH_HEADER = /^\*\*\* (?:Add File|Update File|Move to): (.+)$/gm;

function toolPaths(part: Part): string[] {
  if (part.type !== "tool" || part.state?.status !== "completed" || !part.name) return [];
  const input = part.state.input ?? {};
  if (PATCH_TOOLS.has(part.name) && typeof input.patchText === "string") {
    return [...input.patchText.matchAll(PATCH_HEADER)].map((match) => match[1]!.trim());
  }
  const path = input.path ?? input.filePath;
  if (typeof path !== "string") return [];
  // Image generators write their output to `path` too.
  if (WRITE_TOOLS.has(part.name) || /image/i.test(part.name)) return [path];
  return [];
}

/** Paths a single assistant message created or changed, resolved against the session directory. */
export function messagePaths(message: AssistantMessage, directory: string): string[] {
  const paths = [
    ...(message.snapshot?.files ?? []),
    ...(message.content ?? []).flatMap(toolPaths),
  ];
  return [...new Set(paths.map((path) => (isAbsolute(path) ? path : resolve(directory, path))))];
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Newest entry per path; files that no longer exist are dropped. */
export function collect(
  sessions: readonly { readonly session: SessionRef; readonly messages: readonly AssistantMessage[] }[],
  exists: (path: string) => boolean = isFile,
): FileEntry[] {
  const newest = new Map<string, FileEntry>();
  for (const { session, messages } of sessions) {
    for (const message of messages) {
      const time = message.time?.completed ?? message.time?.created ?? 0;
      for (const path of messagePaths(message, session.directory)) {
        const previous = newest.get(path);
        if (previous && previous.time >= time) continue;
        const rel = relative(session.directory, path);
        newest.set(path, {
          path,
          time,
          sessionID: session.id,
          sessionTitle: session.title ?? session.id,
          inside: !rel.startsWith("..") && !isAbsolute(rel),
        });
      }
    }
  }
  return [...newest.values()].filter((entry) => exists(entry.path)).sort((a, b) => b.time - a.time);
}
