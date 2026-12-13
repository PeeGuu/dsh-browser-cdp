// handoff.ts -- the process-wide lease plus the two sentences the tool layer needs from it.
//
// WHY A SINGLETON: the panel route (a human click) and every tool call must consult the SAME lease. A
// per-call lease would let each side believe it owns the page, which is the bug the lease exists to
// prevent. It is module state on purpose -- one browser, one owner -- and it is pure to construct, so a
// test can replace the clock without touching the host.
//
// WHAT IT DOES NOT DO: it does not pause the agent's process, block a queue, or touch the page. It answers
// one question ("is a person driving right now?") in microseconds and lets the caller decide.

import { createHandoffLease, HANDOFF_ACTIVE, type HandoffLease, type LeaseSnapshot } from './handoff-lease.ts'

/** The lease the panel and the tool layer share. */
export const panelLease: HandoffLease = createHandoffLease()

/**
 * Tools that stay callable while a human holds the page.
 *
 * `bcdp_space` owns the takeover/release verbs (a refused "release" would be a trap), `bcdp_status` is
 * read-only and is how the model learns something is wrong, and `bcdp_help` touches nothing. Everything
 * else can change the page, and a page a person is typing into is not the model's to change.
 */
export const HANDOFF_EXEMPT_TOOLS: ReadonlySet<string> = new Set(['bcdp_space', 'bcdp_status', 'bcdp_help'])

/** The refusal the tool layer returns, or null when this call may proceed. */
export function handoffGate(toolName: string, lease: HandoffLease = panelLease): { ok: false; code: typeof HANDOFF_ACTIVE; retry: 'never'; handoffActive: true; text: string; retryInMs: number } | null {
  if (HANDOFF_EXEMPT_TOOLS.has(toolName)) return null
  const state = lease.status()
  if (!state.handoffActive) return null
  return {
    ok: false,
    code: HANDOFF_ACTIVE,
    // `errors.ts` retry advice for this code is 'never': waiting is not a retry, and a model that
    // retried would be the queue this gate exists to avoid.
    retry: 'never',
    handoffActive: true,
    retryInMs: state.remainingMs,
    text:
      `USER_CONTROLLING (handoff_active): a person is driving this browser right now (lease has ${Math.ceil(state.remainingMs / 1000)}s left). ` +
      'Nothing was dispatched and nothing was queued. Either wait for the page to be handed back, or call ' +
      'bcdp_space({op:"takeover"}) to take control explicitly.',
  }
}

/** The panel's three verbs over one lease. */
export function panelHandoff(op: string, body: Record<string, unknown>, lease: HandoffLease = panelLease): { status: number; payload: Record<string, unknown> } {
  if (op === 'takeover') {
    const out = lease.acquire('human', { ttlMs: typeof body.ttlMs === 'number' ? body.ttlMs : undefined })
    // Taking over is always allowed (a person is at the panel), so this branch cannot refuse; keep the
    // union handling honest anyway.
    if (!out.ok) return { status: 409, payload: { ok: false, code: out.code, lease: out.snapshot } }
    return { status: 200, payload: { ok: true, op, changed: out.changed, lease: out.snapshot } }
  }
  if (op === 'release') {
    return { status: 200, payload: { ok: true, op, lease: lease.release() } }
  }
  if (op === 'status' || op === '') {
    return { status: 200, payload: { ok: true, op: 'status', lease: lease.status() } }
  }
  return { status: 400, payload: { ok: false, error: 'op must be takeover | release | status' } }
}

/** The panel's banner text: what a watcher must be told, in one line, with no invented state. */
export function handoffBanner(state: LeaseSnapshot): string {
  if (!state.handoffActive) return ''
  const secs = Math.ceil(state.remainingMs / 1000)
  return `A person is driving — the agent is paused from acting on this page (returns automatically in ${secs}s)`
}
