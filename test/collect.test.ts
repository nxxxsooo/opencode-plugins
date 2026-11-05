import { describe, expect, test } from "bun:test";
import { collect, messagePaths, type AssistantMessage } from "../src/collect.ts";

const dir = "/work/project";

const tool = (name: string, input: Record<string, unknown>, status = "completed") => ({
  type: "tool",
  name,
  state: { status, input },
});

describe("messagePaths", () => {
  test("resolves snapshot files against the session directory", () => {
    expect(messagePaths({ snapshot: { files: ["docs/a.md", "b.json"] } }, dir)).toEqual([
      "/work/project/docs/a.md",
      "/work/project/b.json",
    ]);
  });

  test("reads write, edit and image tool paths, including outside the project", () => {
    const message: AssistantMessage = {
      content: [
        tool("write", { path: "/elsewhere/out.html" }),
        tool("edit", { filePath: "src/x.ts" }),
        tool("generate_image", { path: "/tmp/cover.png" }),
        tool("read", { path: "/ignored.md" }),
        tool("write", { path: "/failed.md" }, "error"),
      ],
    };
    expect(messagePaths(message, dir)).toEqual(["/elsewhere/out.html", "/work/project/src/x.ts", "/tmp/cover.png"]);
  });

  test("parses added, updated and moved files from patch text", () => {
    const patchText = [
      "*** Begin Patch",
      "*** Add File: docs/new.md",
      "+hello",
      "*** Update File: /abs/old.md",
      "*** Move to: /abs/renamed.md",
      "*** Delete File: gone.md",
      "*** End Patch",
    ].join("\n");
    expect(messagePaths({ content: [tool("patch", { patchText })] }, dir)).toEqual([
      "/work/project/docs/new.md",
      "/abs/old.md",
      "/abs/renamed.md",
    ]);
  });
});

describe("collect", () => {
  test("keeps the newest entry per path, drops missing files and flags outside paths", () => {
    const session = { id: "s1", title: "Session one", directory: dir };
    const other = { id: "s2", directory: dir };
    const files = collect(
      [
        { session, messages: [{ time: { completed: 10 }, snapshot: { files: ["a.md", "gone.md"] } }] },
        { session: other, messages: [{ time: { completed: 20 }, content: [tool("write", { path: "/out/b.png" }), tool("write", { path: "a.md" })] }] },
      ],
      (path) => !path.endsWith("gone.md"),
    );
    expect(files).toEqual([
      { path: "/work/project/a.md", time: 20, sessionID: "s2", sessionTitle: "s2", inside: true },
      { path: "/out/b.png", time: 20, sessionID: "s2", sessionTitle: "s2", inside: false },
    ]);
  });
});
