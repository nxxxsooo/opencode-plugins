import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { canOverwriteTabLabel, tabLabel } from "./tui.js";

const DB_NAME = "conversation_summaries.db";

function databasePath(transcriptPath, agyHome) {
  if (agyHome) return join(agyHome.replace(/^~(?=\/|$)/, homedir()), DB_NAME);
  if (typeof transcriptPath === "string" && transcriptPath) {
    // <home>/brain/<id>/.system_generated/logs/transcript.jsonl
    const derived = resolve(transcriptPath, "../../../../..", DB_NAME);
    if (existsSync(derived)) return derived;
  }
  return join(homedir(), ".gemini", "antigravity-cli", DB_NAME);
}

async function lookupTitle({ conversationId, transcriptPath }) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(databasePath(transcriptPath, process.env.AGY_HOME), {
    readOnly: true,
    timeout: 300,
  });
  try {
    return db.prepare("SELECT title FROM conversation_summaries WHERE conversation_id = ?")
      .get(conversationId)?.title;
  } finally {
    db.close();
  }
}

export async function syncTabTitle(
  payload,
  { getTitle, getTab, renameTab, readLastSet = () => {}, saveLastSet = () => {} },
) {
  if (typeof payload?.conversationId !== "string" || !payload.conversationId) return;
  const label = tabLabel(await getTitle(payload));
  if (!label) return;

  const tab = getTab();
  if (tab?.pane_count !== 1 || tab.label === label) return;
  if (!canOverwriteTabLabel(tab.label, readLastSet())) return;

  renameTab(label);
  saveLastSet(label);
}

async function main() {
  const { HERDR_ENV, HERDR_TAB_ID, HERDR_BIN_PATH, PLUGIN_DATA } = process.env;
  if (HERDR_ENV !== "1" || !HERDR_TAB_ID) return;

  const payload = JSON.parse(readFileSync(0, "utf8"));
  const tab = (...args) => execFileSync(HERDR_BIN_PATH || "herdr", ["tab", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 600,
    killSignal: "SIGKILL",
  });
  const lastSetFile = PLUGIN_DATA
    && join(PLUGIN_DATA, `last-set-${encodeURIComponent(HERDR_TAB_ID)}.json`);

  await syncTabTitle(payload, {
    getTitle: lookupTitle,
    getTab: () => JSON.parse(tab("get", HERDR_TAB_ID)).result?.tab,
    renameTab: (label) => tab("rename", HERDR_TAB_ID, label),
    readLastSet() {
      if (!lastSetFile) return;
      try {
        return JSON.parse(readFileSync(lastSetFile, "utf8"));
      } catch {
        // Missing or damaged state does not confer ownership of a label.
      }
    },
    saveLastSet(label) {
      if (!lastSetFile) return;
      mkdirSync(PLUGIN_DATA, { recursive: true });
      writeFileSync(lastSetFile, JSON.stringify(label));
    },
  });
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    // Hooks must not interrupt an agy session when local state or herdr is unavailable.
  } finally {
    process.stdout.write("{}\n");
  }
}
