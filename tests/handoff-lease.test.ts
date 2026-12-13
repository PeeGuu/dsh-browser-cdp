// handoff-lease.test.ts -- the state machine, with a controllable clock.
//
// Each test is one thing a real session does: the human takes the page, the agent is refused (not
// queued), the human walks away and control returns on its own, the panel click repeats, the agent
// takes over explicitly. If any of those silently changed meaning, a person editing a form would see
// the model act on it -- the exact failure the lease exists to prevent.
import { describe, expect, it } from 'vitest'
import {
  clampTtl,
  createHandoffLease,
  DEFAULT_LEASE_TTL_MS,
  HANDOFF_ACTIVE,
  MAX_LEASE_TTL_MS,
  MIN_LEASE_TTL_MS,
} from '../src/cast/handoff-lease.ts'

function clock(start = 1_000) {
  let at = start
  return {
    now: () => at,
    advance(ms: number) {
      at += ms
    },
  }
}

describe('the basic handback', () => {
  it('walks agent -> human -> agent and records who held it when', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })

    expect(lease.status().owner).toBe('none')

    const toHuman = lease.acquire('human', { ttlMs: 60_000 })
    expect(toHuman.ok).toBe(true)
    expect(lease.status().owner).toBe('human')
    expect(lease.status().handoffActive).toBe(true)
    expect(lease.status().lastHumanAt).toBe(1_000)

    c.advance(5_000)
    // A live human lease is not stolen silently: the agent asks (a panel U-turn / explicit takeover).
    // The passive paths back are TTL expiry (below) and `release()`.
    const back = lease.acquire('agent', { force: true })
    expect(back.ok).toBe(true)
    expect(lease.status().owner).toBe('agent')
    expect(lease.status().handoffActive).toBe(false)
    expect(lease.status().expiresAt).toBeNull()
    expect(lease.status().lastAgentAt).toBe(6_000)
    expect(lease.status().lastHumanAt).toBe(1_000) // history survives the handback
  })

  it('refuses the agent while a person holds it, and says how long to wait', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('human', { ttlMs: 30_000 })
    c.advance(10_000)

    const denied = lease.acquire('agent')
    expect(denied.ok).toBe(false)
    if (denied.ok) throw new Error('unreachable')
    expect(denied.code).toBe(HANDOFF_ACTIVE)
    expect(denied.retryInMs).toBe(20_000)
    // A refusal is not a state change: the human keeps the page.
    expect(lease.status().owner).toBe('human')
  })

  it('lets the agent take over only when it ASKS (force)', () => {
    const lease = createHandoffLease({ now: clock().now })
    lease.acquire('human', { ttlMs: 60_000 })
    const forced = lease.acquire('agent', { force: true })
    expect(forced.ok).toBe(true)
    expect(lease.status().owner).toBe('agent')
    expect(lease.status().expired).toBe(false)
  })
})

describe('ttl expiry', () => {
  it('returns the page to the agent on its own and marks the lease expired', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('human', { ttlMs: 2_000 })

    c.advance(1_999)
    expect(lease.status().handoffActive).toBe(true)
    expect(lease.status().remainingMs).toBe(1)

    c.advance(1)
    const after = lease.status()
    expect(after.owner).toBe('agent')
    expect(after.handoffActive).toBe(false)
    expect(after.expired).toBe(true)
    expect(after.expiresAt).toBeNull()

    // The agent is no longer refused once the human lease has run out.
    expect(lease.acquire('agent').ok).toBe(true)
  })

  it('clears the expired marker on the next explicit handoff', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('human', { ttlMs: 1_000 })
    c.advance(2_000)
    expect(lease.status().expired).toBe(true)
    lease.acquire('human', { ttlMs: 1_000 })
    expect(lease.status().expired).toBe(false)
    expect(lease.status().handoffActive).toBe(true)
  })
})

describe('duplicate acquire', () => {
  it('extends a human lease without moving `since`', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('human', { ttlMs: 10_000 })
    const firstSince = lease.status().since

    c.advance(4_000)
    const again = lease.acquire('human', { ttlMs: 10_000 })
    expect(again.ok).toBe(true)
    if (!again.ok) throw new Error('unreachable')
    expect(again.changed).toBe(false) // same owner: idempotent
    expect(lease.status().since).toBe(firstSince)
    // The deadline is the later of (remaining deadline, now) plus the new ttl: a repeat click
    // extends the hold and can never shorten it.
    expect(lease.status().expiresAt).toBe(11_000 + 10_000)
    expect(lease.status().lastHumanAt).toBe(5_000)
  })

  it('treats a repeated agent acquire as a no-op', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('agent')
    const since = lease.status().since
    c.advance(3_000)
    const again = lease.acquire('agent')
    expect(again.ok).toBe(true)
    if (!again.ok) throw new Error('unreachable')
    expect(again.changed).toBe(false)
    expect(lease.status().since).toBe(since)
  })
})

describe('release', () => {
  it('hands the page back immediately, whatever the ttl said', () => {
    const c = clock()
    const lease = createHandoffLease({ now: c.now })
    lease.acquire('human', { ttlMs: MAX_LEASE_TTL_MS })
    c.advance(1_000)
    const snap = lease.release()
    expect(snap.owner).toBe('agent')
    expect(snap.handoffActive).toBe(false)
    expect(snap.expiresAt).toBeNull()
    expect(lease.acquire('agent').ok).toBe(true)
  })
})

describe('clampTtl', () => {
  it('keeps a caller inside the allowed window instead of trusting the number', () => {
    expect(clampTtl(undefined)).toBe(DEFAULT_LEASE_TTL_MS)
    expect(clampTtl(0)).toBe(MIN_LEASE_TTL_MS)
    expect(clampTtl(-5)).toBe(MIN_LEASE_TTL_MS)
    expect(clampTtl(86_400_000)).toBe(MAX_LEASE_TTL_MS)
    expect(clampTtl('10000')).toBe(DEFAULT_LEASE_TTL_MS) // a string is not a ttl
    expect(clampTtl(45_000)).toBe(45_000)
  })
})
