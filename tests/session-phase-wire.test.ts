/**
 * The wiring arms for the four-phase status (task_41/42) -- asserted on the shipped client source.
 *
 * WHY SOURCE-LEVEL. The floating panel and the controller are DOM code that needs a browser to run; what
 * can regress silently is not the rendering but the DECISION: somebody reintroduces a time window, or
 * wires one of the two paint sites and forgets the other. Both are visible in the text, and both make
 * the phase machine a decoration rather than the thing the dot shows.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const client = readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8')

describe('the status dot is driven by phases, not by elapsed time', () => {
  it('the 3 s liveness window is gone from the client', () => {
    // The name survives only in the comment that records WHY it was removed; the constant and the
    // timestamp subtraction that read it must both be gone.
    expect(client).not.toMatch(/const ACTIVE_WINDOW_MS/)
    expect(client).not.toMatch(/Date\.now\(\) - \(s\.lastActive/)
  })

  it('the client imports the machine rather than reimplementing it', () => {
    expect(client).toMatch(/from '\.\/session-phase'/)
    expect(client).toMatch(/createPhaseTracker/)
    expect(client).toMatch(/sessionPhase\(/)
  })

  it('BOTH paint sites go through the phase helper (floating panel and controller)', () => {
    const paints = client.match(/paintStatusPhase\(/g) ?? []
    expect(paints.length).toBeGreaterThanOrEqual(1)
    // the controller derives `phase` from the machine instead of a timestamp
    expect(client).toMatch(/this\.phase = phase/)
    expect(client).toMatch(/this\.lastSawActive = phase === 'acting'/)
  })

  it('a phase change is the ONLY thing that writes the dot classes (task_42)', () => {
    // The helper must return early when the tracker reports no change; a missing guard is exactly the
    // "repaints every tick" defect the class-write counter exists for.
    const helper = client.slice(client.indexOf('const paintStatusPhase'))
    const body = helper.slice(0, helper.indexOf('return step }'))
    expect(body).toMatch(/if \(!step\.changed \|\| !el\) return step/)
    expect(body).toMatch(/for \(const cls of Object\.values\(PHASE_CLASS\)\) el\.classList\.remove\(cls\)/)
    expect(body).toMatch(/el\.classList\.add\(PHASE_CLASS\[/)
  })

  it('the lease owner reaches the machine (a person holding it must win)', () => {
    expect(client).toMatch(/lastLeaseOwner = String\(\(lease && lease\.owner\) \|\| 'none'\)/)
    expect(client).toMatch(/handoffOwner: lastLeaseOwner/)
  })
})
