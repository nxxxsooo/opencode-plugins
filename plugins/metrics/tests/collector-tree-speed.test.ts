import { describe, expect, test } from "bun:test"
import { createCollector } from "../src/collector"
import { DEFAULT_CONFIG } from "../src/types"

function createEventHarness() {
  const handlers = new Map<string, Array<(event: unknown) => void>>()
  const api = {
    event: {
      on(type: string, handler: (event: unknown) => void) {
        const current = handlers.get(type) ?? []
        current.push(handler)
        handlers.set(type, current)
        return () => handlers.set(type, (handlers.get(type) ?? []).filter((item) => item !== handler))
      },
    },
  }
  let sequence = 0
  return {
    api,
    emit(type: string, properties: Record<string, unknown>) {
      sequence += 1
      const event = { id: `evt_${sequence}`, type, properties }
      for (const handler of handlers.get(type) ?? []) handler(event)
    },
  }
}

function withPerformanceClock(run: (clock: { now: number }) => void): void {
  const descriptor = Object.getOwnPropertyDescriptor(performance, "now")
  const clock = { now: 0 }
  Object.defineProperty(performance, "now", { configurable: true, value: () => clock.now })
  try {
    run(clock)
  } finally {
    if (descriptor) Object.defineProperty(performance, "now", descriptor)
    else delete (performance as unknown as { now?: () => number }).now
  }
}

type Harness = ReturnType<typeof createEventHarness>
type Clock = { now: number }

function createTree(harness: Harness): void {
  harness.emit("session.created", { info: { id: "ses_root" } })
  harness.emit("session.created", { info: { id: "ses_child", parentID: "ses_root" } })
  harness.emit("session.created", { info: { id: "ses_grandchild", parentID: "ses_child" } })
}

function beginTurn(harness: Harness, clock: Clock, sessionID: string, at: number): void {
  clock.now = at
  harness.emit("session.status", { sessionID, status: { type: "busy" } })
}

function finishTurn(harness: Harness, clock: Clock, sessionID: string, at: number): void {
  clock.now = at
  harness.emit("session.status", { sessionID, status: { type: "idle" } })
}

function startStep(harness: Harness, clock: Clock, sessionID: string, messageID: string, at: number): void {
  clock.now = at
  harness.emit("session.next.step.started", { sessionID, assistantMessageID: messageID })
}

function endStep(
  harness: Harness,
  clock: Clock,
  sessionID: string,
  messageID: string,
  tokens: { input: number; output: number },
  at: number,
): void {
  clock.now = at
  harness.emit("session.next.step.ended", {
    sessionID,
    assistantMessageID: messageID,
    tokens: { ...tokens, reasoning: 0, cache: { read: 0, write: 0 } },
  })
}

describe("tree scope average speed", () => {
  test("keeps a child that began before the foreground turn in the window and completion", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      // Child works first, then the foreground turn starts while it is still running.
      beginTurn(harness, clock, "ses_child", 1000)
      startStep(harness, clock, "ses_child", "msg_child", 1100)
      endStep(harness, clock, "ses_child", "msg_child", { input: 40, output: 10 }, 1200)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)
      finishTurn(harness, clock, "ses_root", 2300)

      const active = collector.getAggregate("ses_root", "tree", 4000)
      expect(active?.sessionIDs).toEqual(["ses_root", "ses_child"])
      expect(active?.outputTokens).toBe(30)
      expect(active?.isComplete).toBe(false)
      expect(active?.completeTime).toBeNull()
      expect(active?.requestStartTime).toBe(1000)
      expect(active?.averageTps).toBeCloseTo(10, 5)

      // The child has to finish before the tree can report a settled average.
      finishTurn(harness, clock, "ses_child", 5000)
      const settled = collector.getAggregate("ses_root", "tree", 6000)
      expect(settled?.isComplete).toBe(true)
      expect(settled?.completeTime).toBe(5000)
      expect(settled?.requestStartTime).toBe(1000)
      expect(settled?.outputTokens).toBe(30)
      expect(settled?.averageTps).toBeCloseTo(7.5, 5)

      collector.dispose()
    })
  })

  test("excludes a child that completed before the foreground turn began", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      beginTurn(harness, clock, "ses_child", 500)
      startStep(harness, clock, "ses_child", "msg_old", 600)
      endStep(harness, clock, "ses_child", "msg_old", { input: 40, output: 99 }, 700)
      finishTurn(harness, clock, "ses_child", 800)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)
      finishTurn(harness, clock, "ses_root", 2300)

      const aggregate = collector.getAggregate("ses_root", "tree", 3000)
      expect(aggregate?.sessionIDs).toEqual(["ses_root"])
      expect(aggregate?.childSessionCount).toBe(2)
      expect(aggregate?.outputTokens).toBe(20)
      expect(aggregate?.requestStartTime).toBe(2000)
      expect(aggregate?.completeTime).toBe(2300)
      expect(aggregate?.averageTps).toBeCloseTo(66.7, 5)

      collector.dispose()
    })
  })

  test("measures parallel tree activity as wall-clock span, not summed durations", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)

      beginTurn(harness, clock, "ses_child", 2500)
      startStep(harness, clock, "ses_child", "msg_child", 2600)
      endStep(harness, clock, "ses_child", "msg_child", { input: 40, output: 30 }, 2700)

      const aggregate = collector.getAggregate("ses_root", "tree", 4000)
      expect(aggregate?.outputTokens).toBe(50)
      expect(aggregate?.requestStartTime).toBe(2000)
      expect(aggregate?.isComplete).toBe(false)
      // 50 tokens over the 2000..4000 span. Summing each session's own span would read 14.3.
      expect(aggregate?.averageTps).toBeCloseTo(25, 5)

      collector.dispose()
    })
  })

  test("completes a nested tree only after every admitted descendant finishes", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      beginTurn(harness, clock, "ses_child", 1500)
      startStep(harness, clock, "ses_child", "msg_child", 1600)
      endStep(harness, clock, "ses_child", "msg_child", { input: 40, output: 10 }, 1700)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)
      finishTurn(harness, clock, "ses_root", 2300)

      beginTurn(harness, clock, "ses_grandchild", 3000)
      startStep(harness, clock, "ses_grandchild", "msg_grandchild", 3100)
      endStep(harness, clock, "ses_grandchild", "msg_grandchild", { input: 20, output: 40 }, 3200)
      finishTurn(harness, clock, "ses_grandchild", 3300)

      const active = collector.getAggregate("ses_root", "tree", 5000)
      expect(active?.outputTokens).toBe(70)
      expect(active?.isComplete).toBe(false)
      expect(active?.requestStartTime).toBe(1500)
      expect(active?.averageTps).toBeCloseTo(20, 5)

      finishTurn(harness, clock, "ses_child", 6000)
      const settled = collector.getAggregate("ses_root", "tree", 7000)
      expect(settled?.isComplete).toBe(true)
      expect(settled?.completeTime).toBe(6000)
      expect(settled?.requestStartTime).toBe(1500)
      expect(settled?.averageTps).toBeCloseTo(15.6, 5)

      collector.dispose()
    })
  })

  test("an admitted child waiting for its first token blocks premature completion", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      beginTurn(harness, clock, "ses_child", 1500)
      startStep(harness, clock, "ses_child", "msg_child", 1600)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)
      finishTurn(harness, clock, "ses_root", 2300)

      const active = collector.getAggregate("ses_root", "tree", 4000)
      expect(active?.outputTokens).toBe(20)
      expect(active?.isComplete).toBe(false)
      expect(active?.completeTime).toBeNull()
      // A zero-token child does not widen the numerator's start, but it does hold the tree open.
      expect(active?.requestStartTime).toBe(2000)
      expect(active?.averageTps).toBeCloseTo(10, 5)

      finishTurn(harness, clock, "ses_child", 5000)
      const settled = collector.getAggregate("ses_root", "tree", 6000)
      expect(settled?.isComplete).toBe(true)
      expect(settled?.completeTime).toBe(5000)
      expect(settled?.outputTokens).toBe(20)
      expect(settled?.averageTps).toBeCloseTo(6.7, 5)

      collector.dispose()
    })
  })

  test("current scope and retained parent speed stay parent-only", () => {
    withPerformanceClock((clock) => {
      const harness = createEventHarness()
      const collector = createCollector(harness.api, DEFAULT_CONFIG, () => {})
      createTree(harness)

      beginTurn(harness, clock, "ses_child", 1000)
      startStep(harness, clock, "ses_child", "msg_child", 1100)
      endStep(harness, clock, "ses_child", "msg_child", { input: 40, output: 10 }, 1200)

      beginTurn(harness, clock, "ses_root", 2000)
      startStep(harness, clock, "ses_root", "msg_root", 2100)
      endStep(harness, clock, "ses_root", "msg_root", { input: 100, output: 20 }, 2200)
      finishTurn(harness, clock, "ses_root", 2300)

      const current = collector.getAggregate("ses_root", "current", 4000)
      expect(current?.sessionIDs).toEqual(["ses_root"])
      expect(current?.outputTokens).toBe(20)
      expect(current?.requestStartTime).toBe(2000)
      expect(current?.completeTime).toBe(2300)
      expect(current?.isComplete).toBe(true)
      expect(current?.averageTps).toBeCloseTo(66.7, 5)
      expect(current?.previousAverageTps).toBeCloseTo(66.7, 5)

      // Parent-only retained speed must not stand in for a tree whose total spans a child.
      const tree = collector.getAggregate("ses_root", "tree", 4000)
      expect(tree?.previousAverageTps).toBeNull()

      collector.dispose()
    })
  })
})
