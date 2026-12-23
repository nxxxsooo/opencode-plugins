import { expect, test } from "bun:test"
import { parseLimits, worth } from "../src/length.ts"

const limits = parseLimits({})

test.each([
  ["继续啊", false, false],
  ["还有哪些需要处理", false, false],
  ["一二三四五六七八九十", false, false],
  ["一二三四五六七八九十一", true, false],
  ["更新一下 Crash TUI 的模型", false, false],
  ["一二三四五六七八九十一二三四五", true, false],
  ["一二三四五六七八九十一二三四五六", true, true],
  ["update那个skill", false, false],
  ["looks good", false, false],
  ["why context shrunk", true, true],
  ["what does 好 mean here", true, true],
  ["Wie geht’s dir?", true, true],
  ["ありがとう", true, true],
  ["12345", false, false],
])("%s: note %p, history %p", (text, note, history) => {
  expect(worth(text, limits)).toEqual({ note, history })
})

test("limits can be changed, switched off and are checked", () => {
  expect(worth("还有哪些需要处理", parseLimits({ minCharacters: 7 }))).toEqual({ note: true, history: false })
  const off = parseLimits({ minCharacters: 0, minHistoryCharacters: 0, minWords: 0 })
  expect(worth("继续啊", off)).toEqual({ note: true, history: true })
  expect(worth("looks good", off)).toEqual({ note: true, history: true })
  for (const value of [-1, 1.5, "10"]) {
    expect(() => parseLimits({ minCharacters: value })).toThrow("minCharacters must be a whole number")
  }
})
