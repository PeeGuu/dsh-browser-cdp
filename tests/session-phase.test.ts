/**
 * The four-phase session state machine (task_41/42) -- unit tests.
 *
 * The first three arms are the ones that would have caught the defect this replaces: a phase that
 * depends on a wall clock. There is no clock here to fake, which is why the arms are about EVENTS:
 * the same facts observed twice must not repaint, and a quiet period cannot exist as an input.
 */
import { describe, expect, it } from 'vitest'
import {
  PHASE_CLASS,
  SESSION_PHASES,
  createPhaseTracker,
  sessionPhase,
} from '../src/client/session-phase.ts'

describe('the phase vocabulary', () => {
  it('is the four names, and nothing else', () => {
    expect([...SESSION_PHASES]).toEqual(['arming', 'acting', 'settling', 'handoff'])
  })

  it('maps every phase to exactly one class', () => {
    for (const phase of SESSION_PHASES) {
      expect(PHASE_CLASS[phase]).toBeTypeOf('string')
      expect(PHASE_CLASS[phase]).toMatch(/^dsh-ego-/)
    }
    expect(new Set(Object.values(PHASE_CLASS)).size).toBe(SESSION_PHASES.length)
  })
})

describe('sessionPhase: who is driving', () => {
  it('arming when nothing has driven the page', () => {
    expect(sessionPhase({ sessionId: 'S1' })).toBe('arming')
  })

  it('acting when THIS session drove it', () => {
    expect(sessionPhase({ sessionId: 'S1', focusSessionId: 'S1' })).toBe('acting')
  })

  it('settling when ANOTHER session drove it (this one has nothing to show)', () => {
    expect(sessionPhase({ sessionId: 'S1', focusSessionId: 'S2' })).toBe('settling')
  })

  it('handoff outranks every other fact: a person holding the lease is the one driving', () => {
    expect(sessionPhase({ sessionId: 'S1', focusSessionId: 'S1', handoffOwner: 'human' })).toBe('handoff')
    expect(sessionPhase({ sessionId: 'S1', focusSessionId: 'S2', handoffOwner: 'human' })).toBe('handoff')
    expect(sessionPhase({ handoffOwner: 'human' })).toBe('handoff')
  })

  it('an agent-held lease does NOT mean handoff', () => {
    expect(sessionPhase({ sessionId: 'S1', focusSessionId: 'S1', handoffOwner: 'agent' })).toBe('acting')
  })

  it('a panel with no session id never claims to be the one acting', () => {
    expect(sessionPhase({ sessionId: null, focusSessionId: 'S1' })).toBe('settling')
  })
})

describe('createPhaseTracker: transitions and class writes', () => {
  it('the first observation changes and writes once', () => {
    const t = createPhaseTracker()
    expect(t.observe({ sessionId: 'S1' })).toEqual({ phase: 'arming', changed: true, writes: 1 })
    expect(t.phase).toBe('arming')
    expect(t.writes).toBe(1)
  })

  it('THE REGRESSION: the same session observed repeatedly never repaints', () => {
    // This is the arm the 3 s window failed: with a clock, quiet time itself changed the reading.
    const t = createPhaseTracker()
    t.observe({ sessionId: 'S1', focusSessionId: 'S1' })
    for (let i = 0; i < 50; i += 1) {
      const step = t.observe({ sessionId: 'S1', focusSessionId: 'S1' })
      expect(step.changed).toBe(false)
      expect(step.writes).toBe(0)
    }
    expect(t.writes).toBe(1)
    expect(t.phase).toBe('acting')
  })

  it('walks acting -> settling -> arming, one write per crossing', () => {
    const t = createPhaseTracker()
    expect(t.observe({ sessionId: 'S1', focusSessionId: 'S1' }).phase).toBe('acting')
    // Another session took the page: this panel is no longer the driver, but something is happening.
    expect(t.observe({ sessionId: 'S1', focusSessionId: 'S2' }).phase).toBe('settling')
    // The focus record is gone: nothing is driving at all.
    expect(t.observe({ sessionId: 'S1', focusSessionId: null }).phase).toBe('arming')
    expect(t.writes).toBe(3)
  })

  it('a takeover and a release are each exactly one write', () => {
    const t = createPhaseTracker()
    t.observe({ sessionId: 'S1', focusSessionId: 'S1' })
    expect(t.observe({ sessionId: 'S1', focusSessionId: 'S1', handoffOwner: 'human' })).toMatchObject({ phase: 'handoff', changed: true, writes: 1 })
    expect(t.observe({ sessionId: 'S1', focusSessionId: 'S1', handoffOwner: 'agent' })).toMatchObject({ phase: 'acting', changed: true, writes: 1 })
    expect(t.writes).toBe(3)
  })

  it('never writes twice for one crossing, however many facts change at once', () => {
    const t = createPhaseTracker()
    // session, focus and lease all change together; the phase moves once.
    const step = t.observe({ sessionId: 'S1', focusSessionId: 'S2', handoffOwner: 'human' })
    expect(step).toEqual({ phase: 'handoff', changed: true, writes: 1 })
    expect(t.writes).toBe(1)
  })
})
