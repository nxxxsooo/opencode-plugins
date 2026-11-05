import type { OpenCodeClient } from "@opencode/client";
import { collect, messagePaths, type AssistantMessage, type FileEntry, type SessionRef } from "./collect.ts";

export type Scope = { readonly project: string } | { readonly directory: string };

export type LoadOptions = {
  readonly sessions: number;
  readonly days: number;
};

const MAX_PAGES = 20;
const CONCURRENCY = 4;

type Cached = { readonly updated: number; readonly messages: AssistantMessage[] };
// Completed messages never change, so a session is refetched only after it updates.
const cache = new Map<string, Cached>();

async function sessionMessages(client: OpenCodeClient, session: SessionRef, updated: number): Promise<AssistantMessage[]> {
  const hit = cache.get(session.id);
  if (hit && hit.updated === updated) return hit.messages;
  const messages: AssistantMessage[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await client.message.list(
      cursor ? { sessionID: session.id, cursor, type: "assistant" } : { sessionID: session.id, order: "desc", limit: 200, type: "assistant" },
    );
    // Keep only what collect() reads; full messages carry tool output and are large.
    for (const message of response.data as readonly AssistantMessage[]) {
      const paths = messagePaths(message, session.directory);
      if (paths.length) messages.push({ time: message.time, snapshot: { files: paths } });
    }
    cursor = response.cursor.next ?? undefined;
    if (!cursor || response.data.length === 0) break;
  }
  cache.set(session.id, { updated, messages });
  return messages;
}

async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export async function loadFiles(client: OpenCodeClient, scope: Scope, options: LoadOptions): Promise<FileEntry[]> {
  const since = Date.now() - options.days * 86_400_000;
  const listed = await client.session.list({ ...scope, limit: options.sessions, order: "desc" });
  const recent = listed.data.filter((session) => session.time.updated >= since);
  const loaded = await mapLimited(recent, CONCURRENCY, async (info) => {
    const session: SessionRef = { id: info.id, title: info.title, directory: info.location.directory };
    return { session, messages: await sessionMessages(client, session, info.time.updated) };
  });
  return collect(loaded);
}
