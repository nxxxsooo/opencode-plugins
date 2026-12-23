import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { syncTabTitle } from "./agy-hook.js";

test("renames a sole-pane tab only when the label is writable", async () => {
  for (const [paneCount, current, lastSet, expected] of [
    [1, "9", undefined, "Feature｜First title"],
    [2, "9", undefined, undefined],
    [undefined, "9", undefined, undefined],
    [1, "My workspace", undefined, undefined],
    [1, "Previous title", "Previous title", "Feature｜First title"],
    [1, "Fix｜Previous title", undefined, "Feature｜First title"],
    [1, "Feature｜First title", undefined, undefined],
  ]) {
    const renamed = [];
    const saved = [];
    await syncTabTitle({ conversationId: "abc" }, {
      getTitle: ({ conversationId }) => {
        assert.equal(conversationId, "abc");
        return " 1123｜ Feature｜First  title ";
      },
      getTab: () => ({ pane_count: paneCount, label: current }),
      renameTab: (label) => renamed.push(label),
      readLastSet: () => lastSet,
      saveLastSet: (label) => saved.push(label),
    });
    assert.deepEqual(renamed, expected ? [expected] : [], `rename: ${paneCount}, ${current}`);
    assert.deepEqual(saved, renamed);
  }
});

test("does not query herdr when there is no usable title", async () => {
  for (const title of [undefined, "", "New session"]) {
    await syncTabTitle({ conversationId: "abc" }, {
      getTitle: () => title,
      getTab: () => assert.fail("should not query herdr"),
    });
  }
});

test("hook exits successfully and prints exactly one JSON object on bad stdin", () => {
  const script = fileURLToPath(new URL("./agy-hook.js", import.meta.url));
  const env = { ...process.env, HERDR_TAB_ID: "test:tab" };
  delete env.HERDR_ENV;
  for (const hookEnv of [env, { ...env, HERDR_ENV: "1" }]) {
    const result = spawnSync(process.execPath, [script, "Stop"], {
      env: hookEnv,
      input: "{malformed",
      encoding: "utf8",
      timeout: 2_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "{}\n");
  }
});
