// dialog-runner.ts -- trigger, find, act, prove. The four moves, one order, no shortcuts.
//
// WHY THE ORDER IS THE DESIGN. Every plausible way to "handle a dialog" that skips a move fails in a way
// that looks like success:
//   * skip TRIGGER  -> nothing was asked for, and the runner finds an unrelated dialog (or none) -- the
//                      page never wanted a file;
//   * skip FIND     -> a click goes to whatever window is at those coordinates now;
//   * skip ACT      -> the run reports "dialog handled" having pressed nothing;
//   * skip PROVE    -> the click landed, the page still has no file, and the report says ok.
// So the four moves are sequential, each one's failure is a different refusal code, and `ok: true` is
// only ever returned after the PAGE -- not the desktop side -- says the outcome happened.
//
// WHY THE PORTS ARE INJECTED. The page is CDP and the desktop is wpm-mcp; neither is available in a unit
// test, and both are asynchronous and flaky in different ways. Injecting them is what lets the three
// recipes be tested for their SHAPE (which window, which label, which proof) without a browser or a
// desktop, and lets the live run be the same code path with real ports.

import { bindStep, dialogRecipe, type DialogRecipe } from './dialog-recipes.ts'

/** The page side (CDP). One script in, one JSON value out; promises are awaited by the port. */
export interface DialogPage {
  evaluate(script: string): Promise<unknown>
}

/** The desktop side: the narrow support channel from `desktop-support.ts`. */
export interface DialogSupport {
  call(call: { tool: string; args?: Record<string, unknown> }): Promise<{
    ok: boolean
    tool: string
    refusal?: string
    text?: string
    data?: unknown
  }>
}

export interface DialogRunOptions {
  /** The value a step needs (a file path, nothing for the others). */
  value?: string
  /** The accept control's name, when the dialog's default label is not what this locale uses. */
  accept?: string
  /** Override the recipe's wait budget (tests use a small one). */
  waitMs?: number
  /** Poll interval; injected so a test does not sleep for real seconds. */
  pollMs?: number
  /** Sleep seam (tests). */
  sleep?: (ms: number) => Promise<void>
}

export interface DialogStepResult {
  tool: string
  ok: boolean
  refusal?: string
}

export interface DialogRunResult {
  ok: boolean
  scenario: string
  via: 'support'
  refusal?: string
  /** One sentence for the model AND the panel; names the move that failed. */
  text: string
  hwnd?: string
  detectedBy?: 'window-title' | 'element-text'
  steps: DialogStepResult[]
  /** Whatever the page's proof script returned, verbatim. */
  verify?: unknown
}

/** Refusals of THIS runner (the support vocabulary stays untouched). */
export const DIALOG_UNKNOWN = 'dialog_unknown'
export const DIALOG_TRIGGER_FAILED = 'dialog_trigger_failed'
export const DIALOG_NOT_FOUND = 'dialog_not_found'
export const DIALOG_STEP_MISSING = 'dialog_step_missing'
export const DIALOG_UNVERIFIED = 'dialog_unverified'

interface WindowRow {
  hwnd?: string
  title?: string
  className?: string
  class?: string
  process?: string
  exe?: string
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** The window list, as the support channel reports it. Tolerant: the shape is the sibling plugin's. */
function windowsOf(data: unknown): WindowRow[] {
  const d = data as { windows?: unknown; result?: { windows?: unknown } }
  const list = Array.isArray(d?.windows) ? d.windows : Array.isArray(d?.result?.windows) ? d.result.windows : []
  return list.filter((w): w is WindowRow => !!w && typeof w === 'object')
}

function matchesTitle(row: WindowRow, recipe: DialogRecipe): boolean {
  const title = String(row.title ?? '')
  if (!recipe.detect.pattern.test(title)) return false
  const cls = String(row.className ?? row.class ?? '')
  if (recipe.detect.className && cls && !cls.toLowerCase().includes(recipe.detect.className.toLowerCase())) return false
  return true
}

/** Element labels from a snapshot result, whichever shape the sibling plugin answered with. */
function labelsOf(data: unknown): Array<{ label?: string; name?: string }> {
  const d = data as { elements?: unknown; result?: { elements?: unknown } }
  const list = Array.isArray(d?.elements) ? d.elements : Array.isArray(d?.result?.elements) ? d.result.elements : []
  return list.filter((e): e is { label?: string; name?: string } => !!e && typeof e === 'object')
}

/**
 * Find the dialog. Polls because a dialog is another process's window: it appears when Windows has
 * finished creating it, which is after the page's click returns.
 */
async function findDialog(
  recipe: DialogRecipe,
  support: DialogSupport,
  opts: Required<Pick<DialogRunOptions, 'waitMs' | 'pollMs' | 'sleep'>>,
): Promise<{ hwnd: string; label?: string; detectedBy: DialogRunResult['detectedBy'] } | null> {
  const deadline = Date.now() + opts.waitMs
  for (;;) {
    const list = await support.call({ tool: 'wpm_windows', args: {} })
    if (list.ok) {
      const rows = windowsOf(list.data)
      if (recipe.detect.mode === 'window-title') {
        const hit = rows.find((r) => matchesTitle(r, recipe))
        if (hit?.hwnd) return { hwnd: String(hit.hwnd), detectedBy: 'window-title' }
      } else {
        // Element mode: the surface lives inside another window, so each plausible host is read.
        for (const host of rows.slice(0, 6)) {
          if (!host.hwnd) continue
          const snap = await support.call({ tool: 'wpm_snapshot', args: { hwnd: String(host.hwnd) } })
          if (!snap.ok) continue
          const hit = labelsOf(snap.data).find((e) => recipe.detect.pattern.test(String(e.label ?? e.name ?? '')))
          if (hit) {
            return { hwnd: String(host.hwnd), label: String(hit.label ?? hit.name ?? ''), detectedBy: 'element-text' }
          }
        }
      }
    }
    if (Date.now() >= deadline) return null
    await opts.sleep(opts.pollMs)
  }
}

/**
 * Run one scenario. Never throws: every exit is a result with a code, because the caller is a tool call
 * and a thrown error would be reported as an internal failure instead of "the dialog did not appear".
 */
export async function runDialogScenario(
  id: string,
  page: DialogPage,
  support: DialogSupport,
  options: DialogRunOptions = {},
): Promise<DialogRunResult> {
  const base: DialogRunResult = { ok: false, scenario: id, via: 'support', text: '', steps: [] }
  const recipe = dialogRecipe(id)
  if (!recipe) {
    return { ...base, refusal: DIALOG_UNKNOWN, text: `${DIALOG_UNKNOWN}: no scenario named '${id}'. Known: file-picker, client-certificate, permission-bubble` }
  }

  // 1. TRIGGER. A page that cannot raise the dialog is a refusal, not a wait that runs out later.
  let triggered: unknown
  try {
    triggered = await page.evaluate(recipe.trigger)
  } catch (err) {
    return { ...base, refusal: DIALOG_TRIGGER_FAILED, text: `${DIALOG_TRIGGER_FAILED}: the page could not raise the dialog (${(err as Error)?.message ?? err})` }
  }
  const trig = triggered as { ok?: boolean; why?: string } | null
  if (trig && trig.ok === false) {
    return { ...base, refusal: DIALOG_TRIGGER_FAILED, text: `${DIALOG_TRIGGER_FAILED}: ${trig.why ?? 'the page refused to raise it'}` }
  }

  // 2. FIND.
  const sleep = options.sleep ?? realSleep
  const found = await findDialog(recipe, support, {
    waitMs: options.waitMs ?? recipe.waitMs,
    pollMs: options.pollMs ?? 250,
    sleep,
  })
  if (!found) {
    return {
      ...base,
      refusal: DIALOG_NOT_FOUND,
      text: `${DIALOG_NOT_FOUND}: no window matched ${String(recipe.detect.pattern)} within ${options.waitMs ?? recipe.waitMs}ms. ${recipe.hint}`,
    }
  }

  // 3. ACT. Every step's refusal travels verbatim: a `policy_denied` here means the CALLER's ceiling,
  // not this runner's opinion, and rewriting it would hide who refused.
  const steps: DialogStepResult[] = []
  for (const step of recipe.steps) {
    const bound = bindStep(step, { hwnd: found.hwnd, value: options.value, accept: options.accept, label: found.label })
    if (!bound.ok) {
      return {
        ...base,
        refusal: DIALOG_STEP_MISSING,
        hwnd: found.hwnd,
        detectedBy: found.detectedBy,
        steps,
        text: `${DIALOG_STEP_MISSING}: ${step.tool} needs a value for '${bound.missing}' and none was supplied. Nothing was clicked.`,
      }
    }
    const out = await support.call({ tool: step.tool, args: bound.args })
    steps.push({ tool: step.tool, ok: out.ok, ...(out.refusal ? { refusal: out.refusal } : {}) })
    if (!out.ok) {
      return {
        ...base,
        refusal: out.refusal ?? 'support_failed',
        hwnd: found.hwnd,
        detectedBy: found.detectedBy,
        steps,
        text: `${out.refusal ?? 'support_failed'}: ${step.tool} was refused on the dialog. ${String(out.text ?? '').slice(0, 300)}`,
      }
    }
  }

  // 4. PROVE. The page answers, not the desktop side: "the click landed" is not "the dialog's outcome does".
  let verify: unknown
  try {
    verify = await page.evaluate(recipe.verify)
  } catch (err) {
    verify = { ok: false, why: String((err as Error)?.message ?? err) }
  }
  const verdict = verify as { ok?: boolean; why?: string; count?: number } | null
  if (!verdict || verdict.ok !== true) {
    return {
      ...base,
      refusal: DIALOG_UNVERIFIED,
      hwnd: found.hwnd,
      detectedBy: found.detectedBy,
      steps,
      verify,
      text: `${DIALOG_UNVERIFIED}: the desktop steps ran but the page did not confirm the outcome${verdict?.why ? ` (${verdict.why})` : ''}. ${recipe.hint}`,
    }
  }

  return {
    ok: true,
    scenario: id,
    via: 'support',
    hwnd: found.hwnd,
    detectedBy: found.detectedBy,
    steps,
    verify,
    text: `${id}: answered on the desktop side (${found.detectedBy}) and confirmed by the page.`,
  }
}
