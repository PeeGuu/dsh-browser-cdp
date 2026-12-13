// support-audit.ts -- the browser side's line for a desktop support call.
//
// WHY IT GOES THROUGH panel-audit.ts INSTEAD OF OPENING A FILE. `tests/panel-audit-path.test.ts`
// asserts that exactly ONE module in this plugin opens the panel audit log. A support call is still an
// action this plugin asked for, so it belongs in that one log -- written by that one writer -- with a
// `tool` that says where it came from. A second file would give an incident reviewer two places to
// look and two ways to miss it.
//
// THE MAPPING IS THE WHOLE MODULE, on purpose. The audit vocabulary is the sibling plugin's
// (`docs/handoff-contract.md`), and the field names below are the agreement -- not a local dialect.
// Keeping the translation in one place means a renamed field is one edit, not a hunt.
//
// WHAT IS NOT COPIED. Only the tool name, the ceiling and the verdict travel. The support call's
// arguments can carry a path or a typed value; the audit records that a call happened and how it was
// judged, never what it carried.

import { appendPanelAudit, type PanelAuditEntry, type PanelAuditDeps } from '../cast/panel-audit.ts'
import type { SupportAuditRow } from './desktop-support.ts'

/**
 * Turn one support verdict into an audit line.
 *
 * `actor: 'agent'` is honest: the call was made by the model through the tool surface, not by a person
 * at the panel. `level` carries the action's LOUDEST fallback (what the ceiling was checked against),
 * so a later reader can redo the arithmetic without the wpm contract in front of them.
 */
export function supportAuditEntry(row: SupportAuditRow): PanelAuditEntry {
  return {
    actor: 'agent',
    tool: 'wpm_support',
    action: 'support',
    level: row.worstLevel >= 1 ? row.worstLevel : null,
    door: 'wpm',
    effect: row.ok ? 'applied' : 'refused',
    target: String(row.tool).slice(0, 80),
    // The reason packs the verdict and the caller: the two facts an incident starts from.
    reason: row.refusal
      ? `${row.refusal} (caller=${row.caller}, ceiling=${row.ceiling})`
      : `ok (caller=${row.caller}, ceiling=${row.ceiling})`,
  }
}

/** Write one line for a support call. Non-fatal by construction (see panel-audit.ts). */
export function appendSupportAudit(
  row: SupportAuditRow,
  deps: PanelAuditDeps = {},
): 'logged' | 'unlogged' {
  const result = appendPanelAudit(supportAuditEntry(row), deps)
  return result.ok ? 'logged' : 'unlogged'
}
