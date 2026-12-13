/**
 * The panel's four-phase session state machine (task_41/42).
 *
 * WHY THIS EXISTS. The status dot used to answer "is the agent busy?" with a wall clock: any page whose
 * `lastActive` was within 3 s counted as busy. That is a *liveness* guess, and it is wrong in both
 * directions -- a slow tool call goes quiet for 4 s and the dot says idle while the agent is mid-click;
 * a finished call leaves the dot lit for 3 s after the agent stopped. The 3 s number was the bug: it
 * made the panel's account of who is driving depend on elapsed time rather than on the events the host
 * actually reports.
 *
 * WHAT REPLACES IT. Ownership events, not timestamps. The host already knows WHICH session drove the
 * page (the focus record carries `sessionId`, 0.33.0) and whether a person holds the lease (the handoff
 * lease). Those two facts, plus the panel's own session id, are enough to say which of four phases the
 * panel is in:
 *
 *   arming   nobody has driven this panel's page yet (or this session has not taken it)
 *   acting   THIS session last drove the page -- the dot is lit because the agent really is driving
 *   handoff  a PERSON holds the lease -- they own the desktop/page, the agent is standing off
 *   settling the drive ended and nothing has taken over yet (the band between acting and arming)
 *
 * No clock is read anywhere in this file. That is the point: a phase changes when an EVENT arrives and
 * at no other time, so "3 s of silence" cannot flip it.
 */

/** The four phases, in the order they can be entered. */
export const SESSION_PHASES = ['arming', 'acting', 'settling', 'handoff'] as const

export type SessionPhase = (typeof SESSION_PHASES)[number]

/** The CSS class each phase puts on the panel's status element. */
export const PHASE_CLASS: Record<SessionPhase, string> = {
  arming: 'dsh-ego-arming',
  acting: 'dsh-ego-busy',
  settling: 'dsh-ego-settling',
  handoff: 'dsh-ego-handoff',
}

export interface PhaseFacts {
  /** The panel's own session id, if it has one. */
  sessionId?: string | null
  /** Whose session last drove the page (host-owned focus record). */
  focusSessionId?: string | null
  /** The lease owner: 'human' means a person holds it. */
  handoffOwner?: 'none' | 'agent' | 'human' | string | null
}

/**
 * The phase implied by one snapshot of facts.
 *
 * Precedence is deliberate and total:
 *   1. a held human lease outranks everything (the person IS driving);
 *   2. this session's own focus means the agent is acting;
 *   3. a focus that belongs to ANOTHER session means nothing is being driven here -> settling;
 *   4. no focus at all -> arming.
 */
export function sessionPhase(facts: PhaseFacts): SessionPhase {
  if (facts.handoffOwner === 'human') return 'handoff'
  const focus = facts.focusSessionId || ''
  if (focus) return facts.sessionId && focus === facts.sessionId ? 'acting' : 'settling'
  return 'arming'
}

export interface PhaseTransition {
  phase: SessionPhase
  /** True only on the tick that crossed into a different phase. */
  changed: boolean
  /** Class writes this tick: 0 or 1, never more (task_42). */
  writes: number
}

/**
 * A tracker that turns fact snapshots into transitions and counts its own class writes.
 *
 * The counter is not decoration: task_42's promise is "a phase change touches the class list ONCE",
 * and a promise about write counts is only testable if the writes are counted where they happen. The
 * caller applies `phase` by writing `classList.toggle(PHASE_CLASS[phase], true)` and clearing the
 * others; it must skip that work entirely when `changed` is false.
 */
export function createPhaseTracker() {
  let current: SessionPhase | null = null
  let writes = 0

  return {
    /** Observe one snapshot. Returns the transition and whether the caller should repaint. */
    observe(facts: PhaseFacts): PhaseTransition {
      const next = sessionPhase(facts)
      if (next === current) return { phase: next, changed: false, writes: 0 }
      current = next
      writes += 1
      return { phase: next, changed: true, writes: 1 }
    },
    /** The last phase this tracker entered, or null before the first observation. */
    get phase(): SessionPhase | null {
      return current
    },
    /** Total class writes since creation -- a monotonic counter a test can read. */
    get writes(): number {
      return writes
    },
  }
}
