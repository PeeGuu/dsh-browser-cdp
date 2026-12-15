// trajectory.ts -- an opt-in pointer path, and an honest statement of what it is worth.
//
// WHAT THIS IS. Some drag-and-drop surfaces (sortable lists, sliders, canvas editors) ignore a
// pointer that teleports from A to B; they want intermediate moves. This module produces a path of
// points between two coordinates with a little jitter, so the drag arrives the way a hand would.
//
// WHAT THIS IS NOT, stated here rather than discovered later. It is NOT a promise to pass a bot
// detector. Humanised input is a timing-and-shape change, not a disguise: a detector that fingerprints
// the browser, the CDP session or the event stream still sees this for what it is. Anyone who reads this
// module and concludes "the tool now evades detection" has read it wrong, which is why the sentence is
// in the code, in the result, and in the docs.
//
// WHY IT IS OFF BY DEFAULT AND ENV-GATED. Humanised input is slower (N moves instead of one), changes
// what the page receives, and is the kind of switch that must be a deliberate decision by the operator
// rather than a default a model can flip. `BCDP_HUMANIZE=1` is that decision; without it the generated
// script is byte-identical to the pre-humanise version, which is asserted.
//
// WHY THE MATH IS PURE AND SEEDED. A path with `Math.random()` cannot be tested: the third point differs
// on every run, so "the path stays inside the box" becomes a flaky assertion and the arms get deleted.
// A seeded LCG gives the same path for the same inputs, which is what makes the properties below
// (endpoints exact, progress monotone, jitter bounded, steps clamped) real assertions.

/** Env switch. `1` = paths are humanised; anything else = the old single-move behaviour. */
export const HUMANIZE_ENV = 'BCDP_HUMANIZE'

/** What a humanised path is worth, in the words the result and the docs carry. */
export const HUMANIZE_NOTE =
  'humanized path: intermediate moves only. This is NOT a promise to pass bot detection -- a detector ' +
  'that fingerprints the browser, the CDP session or the event stream still sees what this is.'

/** Defaults: enough intermediate moves to cross a list, few enough that a drag is not a slideshow. */
export const DEFAULT_STEPS = 10
export const DEFAULT_JITTER = 0.12
/** Hard bounds: 0 steps is "not humanised", and more than 60 moves is a drag nobody asked to wait for. */
export const MIN_STEPS = 2
export const MAX_STEPS = 60

export interface TrajectoryOptions {
  steps?: number
  /** Jitter as a fraction of the segment length (0.12 = up to 12%). */
  jitter?: number
  /** Seed for the deterministic generator. Same seed + same endpoints = same path. */
  seed?: number
}

export interface TrajectoryPoint {
  x: number
  y: number
}

/** Is the humanised path enabled for this process? One place, so the answer cannot differ per caller. */
export function humanizeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[HUMANIZE_ENV] === '1'
}

/** A tiny deterministic LCG. Not random, not cryptographic -- just repeatable. */
function lcg(seed: number): () => number {
  let state = (Math.floor(seed) >>> 0) || 1
  return () => {
    // Numerical Recipes' constants: good enough for a jitter walk, and identical across platforms.
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
}

function clampSteps(steps: number | undefined): number {
  const n = Math.round(Number(steps ?? DEFAULT_STEPS))
  if (!Number.isFinite(n)) return DEFAULT_STEPS
  return Math.min(MAX_STEPS, Math.max(MIN_STEPS, n))
}

function clampJitter(jitter: number | undefined): number {
  const v = Number(jitter ?? DEFAULT_JITTER)
  if (!Number.isFinite(v)) return DEFAULT_JITTER
  return Math.min(1, Math.max(0, v))
}

/**
 * Build the path from `from` to `to`, EXCLUDING the start point and INCLUDING the end point.
 *
 * The caller already knows the start: it pressed the button there. Returning it again would make the
 * generated script press twice.
 *
 * Progress is eased (t^0.85) rather than linear -- a hand accelerates then settles, and a perfectly
 * even spacing is the shape a script has. The easing is monotone, so the path never doubles back on
 * itself, which a drag-and-drop target would read as a cancelled gesture.
 */
export function humanizePath(
  from: TrajectoryPoint,
  to: TrajectoryPoint,
  opts: TrajectoryOptions = {},
): TrajectoryPoint[] {
  const steps = clampSteps(opts.steps)
  const jitter = clampJitter(opts.jitter)
  const next = lcg(opts.seed ?? 1)
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const out: TrajectoryPoint[] = []
  for (let i = 1; i <= steps; i += 1) {
    const t = Math.pow(i / steps, 0.85)
    // Perpendicular offset, scaled by the remaining distance: jitter at the start (where a hand is still
    // deciding) and almost none at the end (where it is placing the item).
    const px = length === 0 ? 0 : -dy / length
    const py = length === 0 ? 0 : dx / length
    const wobble = (next() * 2 - 1) * jitter * length * (1 - t)
    const point = { x: from.x + dx * t + px * wobble, y: from.y + dy * t + py * wobble }
    out.push({ x: Math.round(point.x), y: Math.round(point.y) })
  }
  // The ENDPOINT is exact, whatever the jitter did: a drag that stops 3px short drops the item nowhere.
  const last = out[out.length - 1]
  if (last) {
    last.x = Math.round(to.x)
    last.y = Math.round(to.y)
  }
  return out
}

/** The script fragment that walks the path with the page's mouse, DOWN already held. */
export function humanizedDragScript(path: TrajectoryPoint[], pauseMs = 12): string {
  const lines = path.map((p) => `await page.mouse.move(${p.x}, ${p.y})`)
  const pause = pauseMs > 0 ? `await page.waitForTimeout(${Math.round(pauseMs)})\n` : ''
  return `${lines.join('\n')}\n${pause}`
}

/** What the result and the docs say about a path that was actually used. */
export function humanizeReport(path: TrajectoryPoint[]): { steps: number; note: string } {
  return { steps: path.length, note: HUMANIZE_NOTE }
}
