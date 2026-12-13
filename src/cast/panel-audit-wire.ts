// panel-audit-wire.ts -- the adapter between the panel's HTTP entry points and the audit writer.
//
// WHY THIS IS SEPARATE FROM panel-audit.ts: that file owns the FORMAT (field vocabulary, clipping,
// the non-fatal write). This file owns the MAPPING -- which panel intention counts as which action, how
// much of the payload travels into the line, and what a decoded response says about the effect. Keeping
// them apart is what lets the mapping be unit-tested without an HTTP server and the format be tested
// without a panel.
//
// THE CLASSES the observation panel can mutate through:
//   `click` (mousePressed / mouseReleased), `scroll` (mouseWheel), `type` (insertText / keyDown /
//   keyUp), `tab` (switch-tab, close), `navigate` (reload / goto) and `window` (size-sync, presets).
// `mouseMoved` is deliberately NOT classified: hovering changes nothing and a line per mouse move
// would bury the actions that matter.
//
// WHAT NEVER LEAVES THIS FILE: typed text, key codes as content, clipboard data. `payloadLen` carries
// the LENGTH only, which is what "how much did the operator hand over" needs; the content is not the
// audit's business.

import { appendPanelAudit, auditOutcome, type PanelAuditDeps } from './panel-audit.ts'

/** The panel intentions that change the page or the window it lives in. */
export type PanelActionKind = 'click' | 'scroll' | 'type' | 'tab' | 'navigate' | 'window'

/** The line's operation names. Stable strings: a reader groups by them. */
export const PANEL_ACTIONS = {
  click: 'click',
  scroll: 'scroll',
  type: 'type',
  tabSwitch: 'tab-switch',
  tabClose: 'tab-close',
  navigate: 'navigate',
  windowSize: 'window-size',
} as const

/** The pointer/IME classes, keyed by the class they share a name with. */
const INPUT_ACTION: Record<'click' | 'scroll' | 'type', string> = {
  click: PANEL_ACTIONS.click,
  scroll: PANEL_ACTIONS.scroll,
  type: PANEL_ACTIONS.type,
}

/**
 * Map one `/api/bcdp/input` payload `type` onto a class. Returns null for
 * anything that is not an operator mutation (a hover, an unknown value), so the
 * caller can skip the write instead of logging noise.
 */
export function classifyInputType(type: unknown): PanelActionKind | null {
  switch (type) {
    case 'mousePressed':
    case 'mouseReleased':
      return 'click'
    case 'mouseWheel':
      return 'scroll'
    case 'insertText':
    case 'keyDown':
    case 'keyUp':
      return 'type'
    default:
      return null
  }
}

/**
 * How much of the operator's payload the action carried. Only the classes that
 * can carry content report a number; a click or a scroll is 0 because nothing
 * was handed over.
 */
export function payloadLength(body: Record<string, unknown>): number {
  if (typeof body.text === 'string') return body.text.length
  if (typeof body.key === 'string') return body.key.length
  return 0
}

/** A target label a reader can locate the row by: the tab id, never a page body. */
export function targetLabel(body: Record<string, unknown>): string {
  const target = typeof body.targetId === 'string' ? body.targetId.trim() : ''
  return target
}

/**
 * The short reason a refused panel action keeps. Only `reason` / `code` /
 * `error` are consulted and only as strings -- the line must never grow a field
 * that copies a whole response body into the log.
 */
export function refusalReason(payload: unknown): string {
  if (payload === null || typeof payload !== 'object') return ''
  const body = payload as Record<string, unknown>
  for (const key of ['reason', 'code', 'error'] as const) {
    const value = body[key]
    if (typeof value === 'string' && value !== '') return value
  }
  return ''
}

/** One panel intention, already reduced to what the log keeps. */
export interface PanelAuditSite {
  kind: PanelActionKind
  /** `PANEL_ACTIONS.*`; a caller that has its own name may pass it directly. */
  action: string
  target?: string
  /** Why the action did not happen, when it did not. */
  reason?: string
  payloadLen?: number
  /** `true` only when the operation was dispatched AND answered ok. */
  ok: boolean
  /** Which door served it: `worker` (CDP worker), `cli` (channel heredoc), `http`. */
  door?: string | null
  /** Disturbance level when one was decided; the panel path has none today. */
  level?: number | null
}

/**
 * Write one line for one panel intention. Never throws and never refuses the
 * action: the result only says whether a record exists.
 */
export function recordPanelAction(
  site: PanelAuditSite,
  deps: PanelAuditDeps = {},
): 'logged' | 'unlogged' {
  const result = appendPanelAudit(
    {
      actor: 'human',
      tool: 'panel',
      action: site.action,
      level: site.level ?? null,
      door: site.door ?? null,
      effect: site.ok ? 'dispatched' : 'refused',
      target: site.target ?? '',
      reason: site.reason ?? '',
      payloadLen: site.payloadLen ?? 0,
    },
    deps,
  )
  return auditOutcome(result)
}

/** The site of a `/api/bcdp/input` request, ready to record. */
export function inputAuditSite(
  body: Record<string, unknown>,
  outcome: { ok: boolean; door?: string | null; reason?: string },
): PanelAuditSite | null {
  const kind = classifyInputType(body.type)
  if (kind === null) return null
  // classifyInputType only ever answers one of the three pointer/IME classes.
  const action = INPUT_ACTION[kind as 'click' | 'scroll' | 'type']
  return {
    kind,
    action,
    target: targetLabel(body),
    ok: outcome.ok,
    door: outcome.door ?? 'worker',
    reason: outcome.reason ?? '',
    payloadLen: payloadLength(body),
  }
}

/**
 * The site of a whole-route panel action (tab close, tab switch, navigate,
 * window-size): the target is the tab id, and the refusal reason is read from
 * the decoded response rather than invented here.
 */
export function routeAuditSite(
  kind: PanelActionKind,
  action: string,
  body: Record<string, unknown>,
  outcome: { status: number; payload?: unknown; door?: string | null },
): PanelAuditSite {
  return {
    kind,
    action,
    target: targetLabel(body),
    ok: outcome.status < 400,
    door: outcome.door ?? 'http',
    reason: outcome.status < 400 ? '' : refusalReason(outcome.payload),
    payloadLen: 0,
  }
}

/**
 * Attach the audit verdict to a response body -- but ONLY when no line exists.
 *
 * A successful write adds nothing: the response shape stays byte-identical for
 * every caller, which is what keeps existing panel code from having to learn a
 * new field. A failed write adds `audit: "unlogged"` so the caller (and the
 * incident reviewer reading the response) learns that this action has no record.
 */
export function withAudit(body: unknown, outcome: 'logged' | 'unlogged'): unknown {
  if (outcome === 'logged') return body
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, audit: 'unlogged' }
  }
  return { ...(body as Record<string, unknown>), audit: 'unlogged' }
}
