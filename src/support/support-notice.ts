// support-notice.ts -- the one line a watcher sees when the desktop side was asked for help.
//
// WHY THE PANEL NEEDS THIS AT ALL. A support call happens OUTSIDE the page: a native dialog is clicked
// by `wpm`, so nothing in the viewer changes. Without a notice, the panel looks idle while the machine
// is being driven -- and "the agent did something and the screen said nothing" is the failure the HUD
// exists to prevent on the desktop side.
//
// WHY IT IS A SHORT-LIVED STATE AND NOT A LOG. The notice answers "what just happened", which stops
// being true moments later; the durable record is the audit line (the panel audit log, `support-audit.ts`).
// Keeping them apart is deliberate: a notice that lived forever would be a second, worse log, and an
// audit row that expired would be no audit at all.
//
// WHY A MODULE SINGLETON. The support channel runs in the host half and the panel polls the handoff
// route; a per-session object would need threading through both. One browser, one notice -- the same
// argument `handoff.ts` makes for the lease.

/** How long a support call stays on screen. Long enough to be seen on the 5s panel poll, short enough
 *  that a finished dialog does not leave a permanent badge claiming the machine is busy. */
export const SUPPORT_NOTICE_MS = 20_000

export interface SupportNotice {
  /** The `wpm_*` tool the browser asked for. */
  tool: string
  caller: string
  ok: boolean
  refusal?: string
  /** When the call finished (epoch ms). */
  at: number
}

export interface SupportNoticeView {
  /** True while the last call is still recent enough to show. */
  active: boolean
  /** The sentence for the panel; empty when nothing is worth saying. */
  text: string
  tool?: string
  caller?: string
  ok?: boolean
  refusal?: string
  /** Whole seconds since the call, for a countdown-free "just now / 8s ago" reading. */
  ageSec?: number
}

let last: SupportNotice | null = null

/** Record one finished support call. Called from the channel itself so no caller can forget. */
export function noteSupportCall(note: SupportNotice): SupportNotice {
  last = { ...note, at: typeof note.at === 'number' && note.at > 0 ? note.at : Date.now() }
  return last
}

/** The current notice, resolved against `now`. Expired notices answer `active: false` and no text. */
export function supportNotice(now: number = Date.now()): SupportNoticeView {
  if (!last) return { active: false, text: '' }
  const age = Math.max(0, now - last.at)
  if (age > SUPPORT_NOTICE_MS) return { active: false, text: '' }
  const ageSec = Math.floor(age / 1000)
  return {
    active: true,
    text: supportNoticeText(last, ageSec),
    tool: last.tool,
    caller: last.caller,
    ok: last.ok,
    refusal: last.refusal,
    ageSec,
  }
}

/**
 * The sentence itself, kept pure so a test can pin the wording.
 *
 * It names the TOOL and the CALLER but never the arguments: the arguments can carry a path, and the
 * panel is rendered on a page the model can read.
 */
export function supportNoticeText(note: SupportNotice, ageSec: number): string {
  const who = note.caller ? ` (${note.caller})` : ''
  const when = ageSec <= 1 ? 'just now' : `${ageSec}s ago`
  if (note.ok) {
    return `Desktop support: ${note.tool}${who} answered ${when}. The desktop side acted on a native window, not on this page.`
  }
  return `Desktop support refused: ${note.tool}${who} · ${note.refusal ?? 'no reason given'} · ${when}.`
}

/** Test hook: forget the notice. */
export function resetSupportNotice(): void {
  last = null
}
