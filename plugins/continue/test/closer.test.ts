import { expect, test } from "bun:test";
import { Closer, looksOpen, parseOptions, shouldInject } from "../server/closer.ts";

test("options default and reject invalid types/values", () => {
  expect(parseOptions({})).toEqual({ model: undefined, maxNudges: 1, questionTool: "question", inject: true });
  for (const input of [{ model: null }, { model: "foo" }, { model: "a/" }, { model: 1 }, { maxNudges: -1 }, { maxNudges: 1.5 }, { maxNudges: "1" }, { inject: 0 }, { questionTool: "" }, { questionTool: 3 }])
    expect(() => parseOptions(input)).toThrow(Error);
  expect(parseOptions({ model: "a/b/c", maxNudges: 0 }).model).toBe("a/b/c");
});
test("English and Chinese prefilter", () => {
  for (const text of ["Ready?", "可以吗？", "要不要继续", "是否继续", "需要我处理", "你认可吗", "下一步", "待决", "Let me know", "if you want", "would you like", "should I", "next steps", "shall I"])
    expect(looksOpen(text)).toBe(true);
  for (const text of ["", "Done. All tests passed.", "已完成，无遗留事项。", "The question was answered."])
    expect(looksOpen(text)).toBe(false);
});
test("injection guards", () => {
  const options = parseOptions({});
  expect(shouldInject(options, {}, true)).toBe(false);
  expect(shouldInject(options, { question: {} }, false)).toBe(false);
  expect(shouldInject(options, { question: {} }, true)).toBe(true);
  expect(shouldInject({ ...options, inject: false }, { question: {} }, true)).toBe(false);
});
test("brakes, dedupe, prompt reset and interruption", () => {
  const s = new Closer();
  s.prompt("s");
  s.ended("s", "m", "stop");
  expect(s.claim("s", 1)).toBe("m");
  expect(s.claim("s", 1)).toBeUndefined();
  expect(s.consume("s", "m", 1)).toBe(true);
  s.ended("s", "m2", "stop");
  expect(s.claim("s", 1)).toBeUndefined();
  s.prompt("s");
  s.question("s", true);
  s.clear("s", true);
  s.ended("s", "m3", "stop");
  expect(s.claim("s", 1)).toBeUndefined();
  s.prompt("s");
  s.ended("s", "m4", "stop");
  expect(s.claim("s", 1)).toBe("m4");
  s.clear("s");
  expect(s.consume("s", "m4", 1)).toBe(false);
});

test("only prompt creates state; delete removes eligibility", () => {
  const s = new Closer();
  s.ended("unknown", "m", "stop");
  s.clear("unknown", true);
  s.question("unknown", true);
  expect(s.claim("unknown", 1)).toBeUndefined();
  expect(s.current("unknown", "m", 1)).toBe(false);
  expect(s.consume("unknown", "m", 1)).toBe(false);
  expect(s.isKnown("unknown")).toBe(false);
  s.prompt("unknown");
  expect(s.isKnown("unknown")).toBe(true);
  s.ended("unknown", "m", "stop");
  expect(s.claim("unknown", 1)).toBe("m");
  s.delete("unknown");
  s.ended("unknown", "m2", "stop");
  expect(s.isKnown("unknown")).toBe(false);
});
