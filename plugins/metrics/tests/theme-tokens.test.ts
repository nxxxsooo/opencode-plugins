// tests/theme-tokens.test.ts
import { describe, test, expect } from "bun:test"
import { RGBA } from "@opentui/core"
import { resolveMetricsTheme } from "../src/theme-tokens"
import type { MetricsColor } from "../src/types"

const rgb = (r: number, g: number, b: number) => RGBA.fromInts(r, g, b, 255)
const red = (color: MetricsColor) => (color as RGBA).r

const betaTheme = {
  text: {
    default: rgb(1, 1, 1),
    subdued: rgb(2, 2, 2),
    status: { running: rgb(3, 3, 3) },
    action: { primary: { base: rgb(9, 9, 9) } },
    feedback: {
      warning: { default: rgb(4, 4, 4) },
      success: { default: rgb(5, 5, 5) },
    },
  },
}

const currentTheme = {
  text: {
    base: rgb(10, 10, 10),
    muted: rgb(20, 20, 20),
    action: { primary: { base: rgb(30, 30, 30) } },
    feedback: {
      warning: { base: rgb(40, 40, 40) },
      success: { base: rgb(50, 50, 50) },
    },
  },
}

describe("resolveMetricsTheme", () => {
  test("reads beta token names", () => {
    const theme = resolveMetricsTheme(betaTheme)
    expect(red(theme.text)).toBeCloseTo(betaTheme.text.default.r)
    expect(red(theme.textMuted)).toBeCloseTo(betaTheme.text.subdued.r)
    expect(red(theme.accent)).toBeCloseTo(betaTheme.text.status.running.r)
    expect(red(theme.warning)).toBeCloseTo(betaTheme.text.feedback.warning.default.r)
    expect(red(theme.success)).toBeCloseTo(betaTheme.text.feedback.success.default.r)
  })

  test("reads 2.0 token names without status", () => {
    const theme = resolveMetricsTheme(currentTheme)
    expect(red(theme.text)).toBeCloseTo(currentTheme.text.base.r)
    expect(red(theme.textMuted)).toBeCloseTo(currentTheme.text.muted.r)
    expect(red(theme.accent)).toBeCloseTo(currentTheme.text.action.primary.base.r)
    expect(red(theme.warning)).toBeCloseTo(currentTheme.text.feedback.warning.base.r)
    expect(red(theme.success)).toBeCloseTo(currentTheme.text.feedback.success.base.r)
  })

  test("falls back instead of throwing on an unknown theme shape", () => {
    const theme = resolveMetricsTheme({ text: { base: rgb(7, 7, 7) } })
    expect(red(theme.accent)).toBeCloseTo(red(theme.text))
    expect(red(theme.warning)).toBeCloseTo(red(theme.text))
    expect(red(theme.success)).toBeCloseTo(red(theme.text))
  })

  test("survives a missing theme entirely", () => {
    for (const theme of [undefined, {}]) {
      expect(new Set(Object.values(resolveMetricsTheme(theme)))).toEqual(new Set(["#ffffff"]))
    }
  })
})
