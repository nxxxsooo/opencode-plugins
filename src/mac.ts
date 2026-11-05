import { spawn } from "node:child_process";

function run(command: string, args: readonly string[], stdin?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: [stdin === undefined ? "ignore" : "pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr!.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr.trim() || `${command} exited ${code}`))));
    if (stdin !== undefined) child.stdin!.end(stdin);
  });
}

export const openFile = (path: string) => run("open", [path]);
export const revealFile = (path: string) => run("open", ["-R", path]);
export const copyText = (text: string) => run("pbcopy", [], text);

/** Puts the file itself on the clipboard, ready to paste into chat apps or Finder. */
export const copyFile = (path: string) =>
  run("osascript", ["-e", "on run argv", "-e", "set the clipboard to (POSIX file (item 1 of argv))", "-e", "end run", path]);

/** Quick Look stays open until dismissed, so it is detached instead of awaited. */
export function quickLook(path: string): void {
  spawn("qlmanage", ["-p", path], { stdio: "ignore", detached: true }).unref();
}
