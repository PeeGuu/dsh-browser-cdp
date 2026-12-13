// handoff-lease.ts -- who owns the browser right now: the agent, or a person at the panel.
//
// WHY A LEASE AND NOT A FLAG. Two writers (a model call and a human click) act on one page. A boolean
// "handing off" tells the agent to stop but says nothing about WHEN control comes back, so a crashed
// panel or a forgotten U-turn leaves the agent parked forever. A lease has an owner, a start and an
// expiry: the agent can always tell "a human has it until T", and control returns on its own when the
// human walks away. TTL expiry is not an error -- it is the design.
//
// THE FOUR RULES, and why each one exists:
//   1. `human` beats `agent`. A tool call while a person holds the page is refused with
//      `handoff_active`, never queued: the model would otherwise act on a page being edited in front of
//      someone, and the click it "wins" is the one that surprises them.
//   2. A preempted owner must ASK (`force`). Silent stealing is how two writers alternate on one form.
//   3. Re-acquiring an already-held lease is idempotent (extend, do not restart): a panel click that
//      repeats must not reset `since`, or "human has been at this for 5 minutes" becomes unanswerable.
//   4. Expiry is LAZY and observable: `status()` resolves it, reports `expired`, and leaves the lease in
//      the agent's hands -- no timer to leak, no clock to disagree with the caller's.
//
// This module is pure and injectable (clock, ttl): it is the state machine, not the storage. The host
// owns where it lives (the panel process) so two hosts cannot disagree about who owns a page.

/** Who holds the page. `none` only exists before anything happened (or after an explicit release). */
export type LeaseOwner = 'none' | 'agent' | 'human'

/**
 * The failure code a tool call gets while a person holds the page.
 *
 * DELIBERATELY THE EXISTING `USER_CONTROLLING`, not a second word for the same condition: `src/errors.ts`
 * already classifies this state, gives it `retry: 'never'` and points the model at `bcdp_space
 * op=takeover`. A parallel `handoff_active` code would have been normalised straight back to this one
 * (the classifier keys on the word "handoff"), so the wire would have carried two names for one state --
 * exactly the drift the human-check extraction removed elsewhere.
 */
export const HANDOFF_ACTIVE = 'USER_CONTROLLING' as const

/** Default hold: ten minutes. Long enough for a login + 2FA, short enough that a forgotten panel
 *  returns control before lunch. */
export const DEFAULT_LEASE_TTL_MS = 10 * 60 * 1000

/** Hard floor/ceiling for a caller-supplied ttl. A 0ms lease is a bug, a day-long one is a leak. */
export const MIN_LEASE_TTL_MS = 1000
export const MAX_LEASE_TTL_MS = 60 * 60 * 1000

export interface LeaseSnapshot {
  owner: LeaseOwner
  /** When the current owner took it. */
  since: number
  /** When it returns to the agent on its own; null for an agent-owned lease. */
  expiresAt: number | null
  /** millis left on a human lease (0 otherwise). */
  remainingMs: number
  /** A person held it at some point (additive field for tool results). */
  lastHumanAt: number | null
  /** The agent last held it (additive field for tool results). */
  lastAgentAt: number | null
  /** True only while a human lease is live. */
  handoffActive: boolean
  /** True when the LAST human lease ran out without an explicit release. */
  expired: boolean
}

export type AcquireResult =
  | { ok: true; changed: boolean; snapshot: LeaseSnapshot }
  | { ok: false; code: typeof HANDOFF_ACTIVE; snapshot: LeaseSnapshot; retryInMs: number }

export interface HandoffLeaseDeps {
  /** Clock seam: the default reads Date.now, tests pass a controllable one. */
  now?: () => number
}

export interface HandoffLease {
  acquire(owner: 'agent' | 'human', opts?: { ttlMs?: number; force?: boolean }): AcquireResult
  /** Hand the page back to the agent (panel "release" / explicit takeover). */
  release(): LeaseSnapshot
  status(): LeaseSnapshot
}

/** Clamp a caller-supplied ttl into the allowed window instead of trusting it. */
export function clampTtl(ttlMs: unknown): number {
  const value = typeof ttlMs === 'number' && Number.isFinite(ttlMs) ? Math.trunc(ttlMs) : DEFAULT_LEASE_TTL_MS
  if (value < MIN_LEASE_TTL_MS) return MIN_LEASE_TTL_MS
  if (value > MAX_LEASE_TTL_MS) return MAX_LEASE_TTL_MS
  return value
}

/**
 * Create one lease. The state is intentionally tiny (owner + three timestamps): everything else in
 * `status()` is derived, so a snapshot can never contradict the state that produced it.
 */
export function createHandoffLease(deps: HandoffLeaseDeps = {}): HandoffLease {
  const now = deps.now ?? (() => Date.now())
  let owner: LeaseOwner = 'none'
  let since = 0
  let expiresAt: number | null = null
  let lastHumanAt: number | null = null
  let lastAgentAt: number | null = null
  /** Sticky: the last human lease ended by TIME rather than by a release. */
  let expired = false

  function snapshot(): LeaseSnapshot {
    const at = now()
    // Lazy resolution: an expired human lease IS the agent's, without a timer.
    if (owner === 'human' && expiresAt !== null && at >= expiresAt) {
      expired = true
      owner = 'agent'
      since = expiresAt
      expiresAt = null
      lastAgentAt = expiresAt
    }
    const live = owner === 'human' && expiresAt !== null
    return {
      owner,
      since,
      expiresAt: live ? expiresAt : null,
      remainingMs: live && expiresAt !== null ? Math.max(0, expiresAt - at) : 0,
      lastHumanAt,
      lastAgentAt,
      handoffActive: live,
      expired,
    }
  }

  function acquire(next: 'agent' | 'human', opts: { ttlMs?: number; force?: boolean } = {}): AcquireResult {
    const at = now()
    const state = snapshot()
    if (next === 'human') {
      // A human taking over the page is the lease's reason to exist: always allowed.
      const ttl = clampTtl(opts.ttlMs)
      const changed = state.owner !== 'human'
      if (changed) since = at
      owner = 'human'
      expiresAt = (changed ? at : Math.max(state.expiresAt ?? at, at)) + ttl
      lastHumanAt = at
      expired = false
      return { ok: true, changed, snapshot: snapshot() }
    }
    // The agent asks for the page.
    if (state.handoffActive && opts.force !== true) {
      return { ok: false, code: HANDOFF_ACTIVE, snapshot: state, retryInMs: state.remainingMs }
    }
    const changed = state.owner !== 'agent'
    if (changed) since = at
    owner = 'agent'
    expiresAt = null
    lastAgentAt = at
    if (state.handoffActive) expired = false // an explicit takeover, not an expiry
    return { ok: true, changed, snapshot: snapshot() }
  }

  function release(): LeaseSnapshot {
    const at = now()
    owner = 'agent'
    since = at
    expiresAt = null
    lastAgentAt = at
    expired = false
    return snapshot()
  }

  return { acquire, release, status: snapshot }
}
