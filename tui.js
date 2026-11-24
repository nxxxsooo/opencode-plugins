import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const MAX_LENGTH = 28;

export function tabLabel(title) {
  if (typeof title !== "string") return;
  const label = title.replace(/\s+/g, " ").trim().replace(/^\d{4}[｜|]\s*/, "").replace(/^-+\s*/, "");
  if (!label || /^new session(?:\s*[-–—]|$)/i.test(label)) return;
  const chars = [...label];
  return chars.length > MAX_LENGTH
    ? chars.slice(0, MAX_LENGTH - 1).join("").trimEnd() + "…"
    : label;
}

export function canOverwriteTabLabel(current, lastSet) {
  // Digits are herdr defaults; "Type｜Title" labels are ours even after a reload.
  return typeof current === "string"
    && (/^\d+$/.test(current) || current === lastSet || /^[A-Za-z]+｜/.test(current));
}

export default {
  id: "herdr.opencode.tab-title",
  setup(api) {
    const tabID = process.env.HERDR_TAB_ID;
    if (process.env.HERDR_ENV !== "1" || !tabID) return;

    const bin = process.env.HERDR_BIN_PATH || "herdr";
    const tab = (...args) => exec(bin, ["tab", ...args], { timeout: 600 });
    let lastSet;
    let desired;
    let timer;
    let queue = Promise.resolve();

    function currentLabel() {
      const route = api.ui.router.current();
      if (route.type !== "session") return;
      const session = api.data.session.get(route.sessionID);
      if (session && !session.parentID) return tabLabel(session.title);
    }

    function sync() {
      const label = currentLabel();
      if (label === desired) return;
      desired = label;
      clearTimeout(timer);
      if (!label) return;

      timer = setTimeout(() => {
        queue = queue.then(async () => {
          if (label !== desired || label === lastSet || label !== currentLabel()) return;
          const { stdout } = await tab("get", tabID);
          const current = JSON.parse(stdout).result?.tab?.label;
          if (current === label || !canOverwriteTabLabel(current, lastSet)) return;
          if (label !== desired || label !== currentLabel()) return;
          await tab("rename", tabID, label);
          lastSet = label;
        }).catch(() => {});
      }, 150);
    }

    const unsubscribe = api.data.listen(({ details }) => {
      if (details.type === "session.created" || details.type === "session.renamed") sync();
    });
    // A resumed or switched session can already have a title without a new event.
    const poll = setInterval(sync, 250);
    sync();
    return () => {
      desired = undefined;
      clearTimeout(timer);
      clearInterval(poll);
      unsubscribe();
    };
  },
};
