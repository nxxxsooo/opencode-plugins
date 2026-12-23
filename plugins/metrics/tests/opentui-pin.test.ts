// tests/opentui-pin.test.ts
// Guards against the 0.9.2 regression class: `@opentui/core` and `@opentui/solid`
// resolved from a floating range at published-install time. OpenCode hosts share a
// global env-var registry between their embedded OpenTUI copy and the plugin's own
// copy in the same process; a drifted @opentui version registers `OPENTUI_FORCE_UNICODE`
// (and sibling vars) with a different description and the host rejects the plugin's
// TUI entry with "Environment variable "OPENTUI_FORCE_UNICODE" is already registered
// with different configuration".
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const OPENTUI_PINNED_VERSION = "0.9.9"

describe("published dependency pins", () => {
    const pkg = JSON.parse(readFileSync(resolve(import.meta.dir, "../package.json"), "utf8"))

    test("@opentui/core is pinned to the host-matching version", () => {
        expect(pkg.devDependencies["@opentui/core"]).toBe(OPENTUI_PINNED_VERSION)
    })

    test("@opentui/solid is pinned to the same @opentui version", () => {
        expect(pkg.devDependencies["@opentui/solid"]).toBe(OPENTUI_PINNED_VERSION)
    })

    test("bun.lock resolves @opentui/core to the pinned version", () => {
        const lock = readFileSync(resolve(import.meta.dir, "../bun.lock"), "utf8")
        for (const name of ["core", "solid"]) {
            const versions = Array.from(lock.matchAll(new RegExp(`@opentui/${name}@([^"\\s]+)`, "g")), (match) => match[1])
            expect([...new Set(versions)]).toEqual([OPENTUI_PINNED_VERSION])
        }
    })

    test("the host provides OpenTUI and the plugin SDK, so installs never add a second copy", () => {
        for (const name of ["@opencode/plugin", "@opentui/core", "@opentui/solid"]) {
            expect(pkg.peerDependencies[name]).toBeString()
            expect(pkg.peerDependenciesMeta[name]).toEqual({ optional: true })
            expect(pkg.dependencies[name]).toBeUndefined()
        }
    })

    test("solid-js ships as a dependency because hosts do not resolve it for plugins", () => {
        expect(pkg.dependencies["solid-js"]).toBeString()
        expect(pkg.peerDependencies["solid-js"]).toBeUndefined()
    })

    test("published sources import @opentui/core as types only", () => {
        for (const file of pkg.files.filter((name: string) => /^src\/.*\.tsx?$/.test(name))) {
            const source = readFileSync(resolve(import.meta.dir, "..", file), "utf8")
            expect(source).not.toMatch(/import\s+(?!type\b)[^\n]*from\s+["']@opentui\/core["']/)
        }
    })
})
