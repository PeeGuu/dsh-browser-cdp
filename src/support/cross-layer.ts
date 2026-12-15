// cross-layer.ts -- the other half of the product just acted; do not type into it.
//
// WHY THE BROWSER SIDE NEEDS THIS TOO. The desktop plugin can press a native window while this side is
// typing into a page, and the two can be the SAME app (an Electron window with a native dialog on top).
// This side's write that lands 200ms after the desktop's click is a keystroke into whatever the dialog
// just became. Neither layer could see the other's last action before; each only knew its own.
//
// WHY IT IS A MIRROR OF THE DESKTOP HALF'S RULE, NOT A COPY OF ITS CODE. The rule -- "refuse inside N ms
// of the other layer's last audit row" -- has to be the same on both sides or one of them is the hole.
// It is written twice because the two plugins ship separately and neither may depend on the other; it is
// asserted twice for the same reason. What is shared is the CONTRACT: one code (`cross_layer_conflict`),
// one window (1200ms), one source of truth per side (the other side's audit log).
//
// WHY A LOG AND NOT A SERVICE. The other layer's audit log is append-only JSONL with a numeric `ts` --
// the only cross-process fact either side publishes today. Reading its tail costs one syscall, cannot
// deadlock, and needs no broker. A missing or unreadable log means NO conflict: a fresh install, a
// rotated log or a permissions surprise must not disable the browser.
//
// WHAT IT DOES NOT DO. It does not queue, retry or lock. A refusal is advice with numbers attached: the
// model re-reads the page and acts again, which is the only sequence that is safe after the ground moved.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The failure code, in the plugin's own vocabulary (`src/errors.ts` declares it). */
export const CROSS_LAYER_CONFLICT = 'CROSS_LAYER_CONFLICT'

/** Same window as the desktop half: one UI settle plus one round trip, short enough that a person's own
 *  two-handed work never trips it. */
export const DEFAULT_CONFLICT_WINDOW_MS = 1200

/** Tools that WRITE to the page. Reads are exempt: looking cannot disturb anything, and refusing a read
 *  would hide the very state that explains the refusal. */
export const CROSS_LAYER_WRITES: ReadonlySet<string> = new Set([
  'bcdp_click', 'bcdp_type', 'bcdp_key', 'bcdp_hover', 'bcdp_scroll', 'bcdp_drag', 'bcdp_upload',
  'bcdp_download', 'bcdp_navigate', 'bcdp_script', 'bcdp_js', 'bcdp_press', 'bcdp_select_option',
  'bcdp_fill', 'bcdp_eval', 'bcdp_space',
])

export interface CrossLayerVerdict {
  conflict: boolean
  code: string
  ageMs: number | null
  windowMs: number
  reason: string
}

/**
 * The verdict. Pure, so both sides and the tests agree without a clock or a file.
 *
 * Three answers that must not collapse into two:
 *   * no timestamp      -> no conflict (nothing to conflict with);
 *   * a future timestamp -> no conflict (clock skew; a wedge would be worse than a missed guard);
 *   * inside the window  -> conflict, with the age and the window in the sentence.
 */
export function crossLayerVerdict(input: {
  peerLastActivityAt?: number | null
  now?: number
  windowMs?: number
} = {}): CrossLayerVerdict {
  const windowMs = Number.isFinite(Number(input.windowMs)) && Number(input.windowMs) >= 0
    ? Number(input.windowMs)
    : DEFAULT_CONFLICT_WINDOW_MS
  const now = Number.isFinite(Number(input.now)) ? Number(input.now) : Date.now()
  const raw = input.peerLastActivityAt
  const peer = Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : null
  if (peer === null) {
    return {
      conflict: false, code: '', ageMs: null, windowMs,
      reason: 'the desktop layer has no recorded activity (no timestamp) -- nothing to conflict with',
    }
  }
  const age = now - peer
  if (age < 0) {
    return {
      conflict: false, code: '', ageMs: age, windowMs,
      reason: `the desktop layer's timestamp is ${-age}ms in the future (clock skew) -- not treated as a conflict`,
    }
  }
  if (age > windowMs) {
    return {
      conflict: false, code: '', ageMs: age, windowMs,
      reason: `the desktop layer last acted ${age}ms ago, outside the ${windowMs}ms window`,
    }
  }
  return {
    conflict: true,
    code: CROSS_LAYER_CONFLICT,
    ageMs: age,
    windowMs,
    reason:
      `the desktop layer acted ${age}ms ago (window ${windowMs}ms), so the page may already have moved under this call; ` +
      'nothing was sent. Re-read the page with bcdp_page_info, then act again -- repeating the same ref is a click on whatever is there now',
  }
}

/**
 * The desktop layer's last activity, from its own audit log tail.
 *
 * Never throws, never reads the whole file (the log grows without bound and this runs per write), and
 * skips a half-written trailing line instead of reporting "no activity".
 */
export function readPeerActivity(
  file: string,
  fs: { existsSync: (p: string) => boolean; readFileSync: (p: string, enc: 'utf8') => string } = { existsSync, readFileSync },
  tailBytes = 16 * 1024,
): { at: number | null; file: string; why: string } {
  if (!fs.existsSync(file)) return { at: null, file, why: 'the desktop layer\'s audit log does not exist (never ran, or rotated away)' }
  let text: string
  try {
    text = String(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    return { at: null, file, why: `the desktop layer's audit log could not be read (${(err as Error)?.message ?? err})` }
  }
  const sliced = text.length > tailBytes
  const tail = sliced ? text.slice(text.length - tailBytes) : text
  const lines = tail.split('\n')
  const candidates = sliced ? lines.slice(1) : lines
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const line = candidates[i].trim()
    if (!line) continue
    try {
      const row = JSON.parse(line) as { ts?: number }
      const ts = Number(row?.ts)
      if (Number.isFinite(ts) && ts > 0) return { at: ts as number, file, why: '' }
    } catch {
      // A corrupt line is skipped, not fatal.
    }
  }
  return { at: null, file, why: 'no row in the tail carried a numeric ts' }
}

/** Where the desktop plugin writes: `%LOCALAPPDATA%\wpm\audit.log` (its lib/audit.js owns the path). */
export function desktopAuditPath(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.LOCALAPPDATA || join(env.USERPROFILE || env.HOME || '', 'AppData', 'Local')
  return join(base, 'wpm', 'audit.log')
}
