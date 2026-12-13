// trajectory.test.ts -- the opt-in pointer path, its determinism, and the words around it.
//
// The module is small and the failure modes are not: a path that stops short drops the item nowhere; a
// path that doubles back reads as a cancelled gesture; a path generated with Math.random cannot be
// asserted at all ("stays inside the box" becomes flaky and the arm gets deleted). Each of those is a
// case here, plus the two properties that make the switch honest: OFF produces today's script verbatim,
// and the note says out loud that this is not evasion.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_STEPS,
  humanizeEnabled,
  HUMANIZE_ENV,
  HUMANIZE_NOTE,
  humanizePath,
  humanizeReport,
  humanizedDragScript,
  MAX_STEPS,
  MIN_STEPS,
} from '../src/cast/trajectory.ts'

const SRC = fileURLToPath(new URL('../src/index.ts', import.meta.url))

describe('the path', () => {
  it('starts after the origin, ends exactly on the target, and has the requested length', () => {
    const path = humanizePath({ x: 10, y: 20 }, { x: 210, y: 120 }, { steps: 8, seed: 3 })
    expect(path).toHaveLength(8)
    // The start point is NOT repeated: the caller already pressed there.
    expect(path[0]).not.toEqual({ x: 10, y: 20 })
    // The endpoint is exact, whatever the jitter did at the start.
    expect(path[path.length - 1]).toEqual({ x: 210, y: 120 })
  })

  it('makes monotone PROGRESS: every point is further along the segment than the last', () => {
    // Not "x never decreases": perpendicular jitter legitimately pulls one axis back a few pixels, and a
    // test that forbade it would forbid the shape this module exists to produce. The property a drag
    // target cares about is that the pointer never goes BACKWARDS along the gesture.
    const from = { x: 0, y: 0 }
    const to = { x: 100, y: 50 }
    const len = Math.hypot(to.x - from.x, to.y - from.y)
    let previous = 0
    for (const p of humanizePath(from, to, { steps: 12 })) {
      const progress = ((p.x - from.x) * (to.x - from.x) + (p.y - from.y) * (to.y - from.y)) / len
      expect(progress).toBeGreaterThan(previous - 1) // 1px slack for rounding
      previous = progress
    }
  })

  it('stays inside the box between origin and target (jitter is bounded by the segment length)', () => {
    const from = { x: 100, y: 100 }
    const to = { x: 300, y: 100 }
    const path = humanizePath(from, to, { steps: 20, jitter: 0.12, seed: 9 })
    for (const p of path) {
      expect(p.x).toBeGreaterThanOrEqual(from.x - 1)
      expect(p.x).toBeLessThanOrEqual(to.x + 1)
      // Perpendicular jitter is 12% of a 200px segment: ±24px, and it fades to 0 at the end.
      expect(Math.abs(p.y - from.y)).toBeLessThanOrEqual(25)
    }
  })

  it('is DETERMINISTIC: the same seed and endpoints give the same path', () => {
    const a = humanizePath({ x: 0, y: 0 }, { x: 90, y: 40 }, { steps: 7, seed: 42 })
    const b = humanizePath({ x: 0, y: 0 }, { x: 90, y: 40 }, { steps: 7, seed: 42 })
    expect(a).toEqual(b)
    const c = humanizePath({ x: 0, y: 0 }, { x: 90, y: 40 }, { steps: 7, seed: 43 })
    expect(c).not.toEqual(a)
  })

  it('clamps the step count instead of trusting it', () => {
    expect(humanizePath({ x: 0, y: 0 }, { x: 10, y: 10 }, { steps: 1 })).toHaveLength(MIN_STEPS)
    expect(humanizePath({ x: 0, y: 0 }, { x: 10, y: 10 }, { steps: 10_000 })).toHaveLength(MAX_STEPS)
    expect(humanizePath({ x: 0, y: 0 }, { x: 10, y: 10 }, { steps: NaN })).toHaveLength(DEFAULT_STEPS)
  })

  it('handles a zero-length drag without dividing by zero', () => {
    const path = humanizePath({ x: 5, y: 5 }, { x: 5, y: 5 }, { steps: 4 })
    expect(path).toHaveLength(4)
    for (const p of path) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
    expect(path[path.length - 1]).toEqual({ x: 5, y: 5 })
  })

  it('rounds to whole pixels: a fractional mouse.move is not a coordinate a page can hit', () => {
    for (const p of humanizePath({ x: 0.4, y: 0.6 }, { x: 10.2, y: 9.8 }, { steps: 5 })) {
      expect(Number.isInteger(p.x)).toBe(true)
      expect(Number.isInteger(p.y)).toBe(true)
    }
  })
})

describe('the switch', () => {
  it('is OFF unless the operator set it, and reads one variable', () => {
    expect(humanizeEnabled({})).toBe(false)
    expect(humanizeEnabled({ [HUMANIZE_ENV]: '0' })).toBe(false)
    expect(humanizeEnabled({ [HUMANIZE_ENV]: 'true' })).toBe(false)
    expect(humanizeEnabled({ [HUMANIZE_ENV]: '1' })).toBe(true)
  })

  it('the generated body walks the path with the pointer already down', () => {
    const path = humanizePath({ x: 0, y: 0 }, { x: 30, y: 0 }, { steps: 3 })
    const body = humanizedDragScript(path)
    expect(body.match(/page\.mouse\.move\(/g)).toHaveLength(3)
    expect(body).not.toContain('page.mouse.down()')
    expect(body).not.toContain('page.mouse.up()')
  })
})

describe('the words', () => {
  it('says out loud that this is not bot-detection evasion', () => {
    expect(HUMANIZE_NOTE).toContain('NOT a promise to pass bot detection')
    expect(humanizeReport(humanizePath({ x: 0, y: 0 }, { x: 3, y: 3 }, { steps: 3 }))).toMatchObject({
      steps: 3,
      note: HUMANIZE_NOTE,
    })
  })
})

describe('the wiring', () => {
  const index = readFileSync(SRC, 'utf8')

  it('defaults to the pre-humanise script, unchanged', () => {
    // The non-humanised branch is still there and is what runs when the switch is off: a default that
    // changed the payload would break every script-level assertion and every existing user.
    expect(index).toContain('await page.mouse.drag(__coords)')
    expect(index).toContain('humanizeEnabled()')
  })

  it('builds the humanised gesture from the SAME point list', () => {
    expect(index).toContain('buildHumanizedDrag(pts)')
  })

  it('does not expose a tool parameter for it: the switch is the operator\'s, not the model\'s', () => {
    // A `humanize: true` argument would let a model turn this on mid-conversation. The env gate is the
    // approval; the tool surface stays identical.
    const drag = index.slice(index.indexOf("name: 'bcdp_drag'"), index.indexOf("name: 'bcdp_scroll'"))
    // The parameters block specifically: the script builder legitimately reads the env switch.
    const params = drag.slice(drag.indexOf('parameters: {'), drag.indexOf('buildScript:'))
    expect(params).not.toContain('humanize')
  })
})
