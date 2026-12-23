import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";

let current;
const calls = [];
const originalExecFile = childProcess.execFile;
childProcess.execFile = (bin, args, options, callback) => {
  calls.push([bin, args, options]);
  if (args[1] === "rename") current = args[3];
  callback(null, { stdout: JSON.stringify({ result: { tab: { label: current } } }) });
};
syncBuiltinESMExports();
const { default: plugin, tabLabel } = await import("./tui.js");
childProcess.execFile = originalExecFile;
syncBuiltinESMExports();

test("formats titles, preserving the type and collapsing whitespace", () => {
  assert.equal(tabLabel(" 1123｜ Feature｜Show  oc Name\nin herdr "), "Feature｜Show oc Name in her…");
  assert.equal(tabLabel("1123|  Fix spacing"), "Fix spacing");
  assert.equal(tabLabel("Ordinary title"), "Ordinary title");
  assert.equal(tabLabel("🐈".repeat(29)), "🐈".repeat(27) + "…");
  assert.equal(tabLabel("a".repeat(26) + " rest"), "a".repeat(26) + "…");
});

test("skips blank and placeholder titles", () => {
  for (const title of [undefined, "", "  ", "1123｜", "New session", "1123｜New session – today"]) {
    assert.equal(tabLabel(title), undefined);
  }
});

test("renames only default or plugin-owned tab labels", async (t) => {
  const env = ["HERDR_ENV", "HERDR_TAB_ID", "HERDR_BIN_PATH"];
  const saved = env.map((key) => process.env[key]);
  t.after(() => env.forEach((key, i) => {
    if (saved[i] === undefined) delete process.env[key];
    else process.env[key] = saved[i];
  }));
  process.env.HERDR_ENV = "1";
  process.env.HERDR_TAB_ID = "w1:t1";
  delete process.env.HERDR_BIN_PATH;
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

  const session = { title: "First title" };
  let listener;
  const cleanup = plugin.setup({
    ui: { router: { current: () => ({ type: "session", sessionID: "root" }) } },
    data: {
      session: { get: () => session },
      listen(fn) { listener = fn; return () => { listener = undefined; }; },
    },
  });
  t.after(cleanup);
  async function tick(ms = 150) {
    t.mock.timers.tick(ms);
    await setImmediate();
  }
  function renameSession(title) {
    session.title = title;
    listener({ details: { type: "session.renamed" } });
  }

  current = "9";
  await tick();
  assert.deepEqual(calls.splice(0), [
    ["herdr", ["tab", "get", "w1:t1"], { timeout: 600 }],
    ["herdr", ["tab", "rename", "w1:t1", "First title"], { timeout: 600 }],
  ]);
  renameSession("Second title");
  await tick();
  assert.equal(current, "Second title", "may overwrite the last label it set");

  for (const [existing, next, expected] of [
    ["Feature｜Previous label", "Third title", "Third title"],
    ["-- Feature｜Legacy label", "Fourth title", "-- Feature｜Legacy label"],
    ["My workspace", "Fifth title", "My workspace"],
  ]) {
    current = existing;
    renameSession(next);
    await tick();
    assert.equal(current, expected);
  }
  assert.equal(calls.filter(([, args]) => args[1] === "rename").length, 2);
});
