// dialog-runner.test.ts -- three native dialogs, one order, and the four ways it can be wrong.
//
// WHY EVERY RECIPE GETS THE SAME ARMS. The recipes differ in window and label, not in logic, so each one
// is driven through the same four moves: trigger (the page raises it), find (the desktop names it), act
// (the steps run in order), prove (the PAGE confirms). Then the failures a live run actually produces:
// the dialog never appears, a step needs a value nobody supplied, the desktop refuses a step (a ceiling),
// and the steps run but the page does not confirm. Each has its own code, because "it failed" is not an
// answer a caller can act on.
import { describe, expect, it } from 'vitest'
import {
  DIALOG_NOT_FOUND,
  DIALOG_STEP_MISSING,
  DIALOG_TRIGGER_FAILED,
  DIALOG_UNKNOWN,
  DIALOG_UNVERIFIED,
  runDialogScenario,
  type DialogPage,
  type DialogSupport,
} from '../src/support/dialog-runner.ts'
import { bindStep, DIALOG_RECIPES, dialogRecipe } from '../src/support/dialog-recipes.ts'

interface Call {
  tool: string
  args?: Record<string, unknown>
}

/** A page whose scripts answer from a table -- the trigger and the proof are separate answers. */
function page(answers: { trigger?: unknown; verify?: unknown; throwOn?: 'trigger' | 'verify' }): DialogPage & { scripts: string[] } {
  const scripts: string[] = []
  return {
    scripts,
    async evaluate(script: string) {
      scripts.push(script)
      const isVerify = /ok:.*document|permissions|input\[type=file\]';|files/.test(script) && scripts.length > 1
      if (answers.throwOn === 'trigger' && !isVerify) throw new Error('CDP detached')
      if (answers.throwOn === 'verify' && isVerify) throw new Error('page navigated away')
      return isVerify ? answers.verify : answers.trigger
    },
  }
}

/** A support channel driven by a scripted table: windows first, then per-tool answers. */
function support(script: { windows?: unknown[]; snapshot?: unknown[]; calls?: Record<string, { ok: boolean; refusal?: string; text?: string }> }): DialogSupport & { calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    async call(call) {
      calls.push(call)
      if (call.tool === 'wpm_windows') return { ok: true, tool: call.tool, data: { windows: script.windows ?? [] } }
      if (call.tool === 'wpm_snapshot') return { ok: true, tool: call.tool, data: { elements: script.snapshot ?? [] } }
      const preset = script.calls?.[call.tool]
      if (preset) return { ...preset, tool: call.tool }
      return { ok: true, tool: call.tool, text: 'ok' }
    },
  }
}

const PICKER_WINDOW = { hwnd: '0x1a2b', title: 'Open', className: '#32770', process: 'chrome.exe' }
const noSleep = async () => {}

describe('the recipes are data, and the data is complete', () => {
  it('covers exactly the three dialogs the plan names', () => {
    expect(Object.keys(DIALOG_RECIPES).sort()).toEqual(['client-certificate', 'file-picker', 'permission-bubble'])
  })

  it('every recipe can raise its dialog, find it, act and prove -- the four moves are never empty', () => {
    for (const [id, r] of Object.entries(DIALOG_RECIPES)) {
      expect(r.trigger.trim(), `${id} has no trigger`).not.toBe('')
      expect(r.verify.trim(), `${id} has no proof`).not.toBe('')
      expect(r.steps.length, `${id} has no steps`).toBeGreaterThan(0)
      expect(r.detect.pattern.source, `${id} has no detection pattern`).not.toBe('')
      expect(r.waitMs).toBeGreaterThan(0)
    }
  })

  it('the certificate picker states that the NAVIGATION raises it, not a page click', () => {
    // A recipe that claimed a click would send the runner looking for an input that is not there.
    expect(DIALOG_RECIPES['client-certificate'].trigger).toContain('navigation')
  })

  it('unknown ids answer null rather than a default recipe', () => {
    expect(dialogRecipe('uac')).toBeNull()
    expect(dialogRecipe('constructor')).toBeNull()
  })
})

describe('binding step values', () => {
  it('substitutes only $names and leaves literals alone', () => {
    const out = bindStep({ tool: 'wpm_click', args: { hwnd: '$hwnd', x: 10, label: 'Allow' } }, { hwnd: '0x99' })
    expect(out).toEqual({ ok: true, args: { hwnd: '0x99', x: 10, label: 'Allow' } })
  })

  it('refuses the whole step when a value is missing, instead of pasting "undefined"', () => {
    const out = bindStep({ tool: 'wpm_clipboard', args: { op: 'write', text: '$value' } }, {})
    expect(out).toEqual({ ok: false, missing: 'value' })
  })
})

describe('the file picker, end to end against a fake desktop', () => {
  it('triggers, finds the #32770 dialog, pastes the path, clicks accept, and proves via input.files', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true, count: 1 } })
    const s = support({ windows: [{ hwnd: '0x1', title: 'Untitled - Notepad' }, PICKER_WINDOW] })
    const out = await runDialogScenario('file-picker', p, s, { value: 'C:\\tmp\\report.pdf', sleep: noSleep })
    expect(out.ok).toBe(true)
    expect(out.hwnd).toBe('0x1a2b')
    expect(out.detectedBy).toBe('window-title')
    // The order is the contract: clipboard, then paste, then the dialog's default button.
    expect(s.calls.map((c) => c.tool)).toEqual(['wpm_windows', 'wpm_clipboard', 'wpm_key', 'wpm_key'])
    expect(s.calls[1].args).toMatchObject({ op: 'write', text: 'C:\\tmp\\report.pdf' })
    expect(s.calls[2].args).toMatchObject({ hwnd: '0x1a2b', key: 'v' })
    // Accept is Enter, not a control NAME: "Open"/"打开"/"Ouvrir" is a label that can fail to match.
    expect(s.calls[3].args).toMatchObject({ hwnd: '0x1a2b', key: 'Enter' })
    expect(out.verify).toEqual({ ok: true, count: 1 })
  })

  it('refuses rather than clicking a window whose title only LOOKS right (class mismatch)', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true } })
    const s = support({ windows: [{ hwnd: '0x2', title: 'Open', className: 'Chrome_WidgetWin_1' }] })
    const out = await runDialogScenario('file-picker', p, s, { value: 'x', waitMs: 1, sleep: noSleep })
    expect(out.ok).toBe(false)
    expect(out.refusal).toBe(DIALOG_NOT_FOUND)
    expect(s.calls.every((c) => c.tool === 'wpm_windows')).toBe(true)
  })
})

describe('the certificate picker', () => {
  it('clicks the accept control and proves by the page having moved on', async () => {
    const p = page({ trigger: { ok: true, note: 'navigation' }, verify: { ok: true } })
    const s = support({ windows: [{ hwnd: '0x3', title: 'Select a Certificate', className: '#32770' }] })
    const out = await runDialogScenario('client-certificate', p, s, { sleep: noSleep })
    expect(out.ok).toBe(true)
    expect(s.calls.map((c) => c.tool)).toEqual(['wpm_windows', 'wpm_key'])
    expect(s.calls[1].args).toMatchObject({ hwnd: '0x3', key: 'Enter' })
  })

  it('accepts the localised title (the same dialog is "证书" in Chinese)', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true } })
    const s = support({ windows: [{ hwnd: '0x4', title: '选择证书', className: '#32770' }] })
    const out = await runDialogScenario('client-certificate', p, s, { sleep: noSleep })
    expect(out.ok).toBe(true)
    expect(out.hwnd).toBe('0x4')
  })
})

describe('the permission bubble', () => {
  it('finds an element label inside another window and clicks it BY LABEL, not by coordinate', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true, state: 'granted' } })
    const s = support({
      windows: [{ hwnd: '0x5', title: 'example.test - Chrome' }],
      snapshot: [{ name: 'Cancel' }, { name: 'Allow' }],
    })
    const out = await runDialogScenario('permission-bubble', p, s, { sleep: noSleep })
    expect(out.ok).toBe(true)
    expect(out.detectedBy).toBe('element-text')
    const click = s.calls.find((c) => c.tool === 'wpm_click')
    expect(click?.args).toMatchObject({ hwnd: '0x5', label: 'Allow' })
    // A bubble has no coordinates to give, so none may appear.
    expect(click?.args).not.toHaveProperty('x')
  })

  it('does not click a label it cannot read as a decision', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true } })
    const s = support({ windows: [{ hwnd: '0x6', title: 'example.test - Chrome' }], snapshot: [{ name: 'Settings' }, { name: 'Close' }] })
    const out = await runDialogScenario('permission-bubble', p, s, { waitMs: 1, sleep: noSleep })
    expect(out.refusal).toBe(DIALOG_NOT_FOUND)
  })
})

describe('the four ways it can be wrong', () => {
  it('the page cannot raise the dialog: trigger_failed, and nothing is clicked', async () => {
    const p = page({ trigger: { ok: false, why: 'no input[type=file] on the page' } })
    const s = support({})
    const out = await runDialogScenario('file-picker', p, s, { sleep: noSleep })
    expect(out.refusal).toBe(DIALOG_TRIGGER_FAILED)
    expect(out.text).toContain('no input[type=file]')
    expect(s.calls).toHaveLength(0)
  })

  it('the page throws on trigger: reported, not swallowed', async () => {
    const p = page({ trigger: { ok: true }, throwOn: 'trigger' })
    const out = await runDialogScenario('file-picker', p, support({}), { sleep: noSleep })
    expect(out.refusal).toBe(DIALOG_TRIGGER_FAILED)
    expect(out.text).toContain('CDP detached')
  })

  it('a step needs a value nobody supplied: step_missing, and the click does not happen', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true } })
    const s = support({ windows: [PICKER_WINDOW] })
    const out = await runDialogScenario('file-picker', p, s, { sleep: noSleep }) // no `value`
    expect(out.refusal).toBe(DIALOG_STEP_MISSING)
    expect(out.text).toContain("'value'")
    expect(s.calls.map((c) => c.tool)).toEqual(['wpm_windows'])
    expect(out.steps).toEqual([])
  })

  it('the desktop refuses a step: its OWN code travels, so the caller knows who refused', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: true } })
    const s = support({ windows: [PICKER_WINDOW], calls: { wpm_key: { ok: false, refusal: 'policy_denied', text: 'level 1 louder than ceiling 2' } } })
    const out = await runDialogScenario('file-picker', p, s, { value: 'x', accept: 'Open', sleep: noSleep })
    expect(out.ok).toBe(false)
    expect(out.refusal).toBe('policy_denied')
    expect(out.steps).toEqual([{ tool: 'wpm_clipboard', ok: true }, { tool: 'wpm_key', ok: false, refusal: 'policy_denied' }])
    expect(out.text).toContain('ceiling 2')
  })

  it('the steps ran but the page does not confirm: unverified, never ok', async () => {
    const p = page({ trigger: { ok: true }, verify: { ok: false, why: 'still 0 files' } })
    const s = support({ windows: [PICKER_WINDOW] })
    const out = await runDialogScenario('file-picker', p, s, { value: 'x', accept: 'Open', sleep: noSleep })
    expect(out.ok).toBe(false)
    expect(out.refusal).toBe(DIALOG_UNVERIFIED)
    expect(out.text).toContain('still 0 files')
    // The steps are reported even on failure: what was pressed is part of the answer.
    expect(out.steps).toHaveLength(3)
  })

  it('an unknown scenario is refused by name, with the three that exist', async () => {
    const out = await runDialogScenario('uac', page({}), support({}), {})
    expect(out.refusal).toBe(DIALOG_UNKNOWN)
    expect(out.text).toContain('file-picker')
    expect(out.text).toContain('permission-bubble')
  })

  it('waits for a dialog that appears late instead of giving up on the first poll', async () => {
    let polls = 0
    const s: DialogSupport = {
      async call(call) {
        if (call.tool !== 'wpm_windows') return { ok: true, tool: call.tool }
        polls += 1
        return { ok: true, tool: call.tool, data: { windows: polls >= 3 ? [PICKER_WINDOW] : [] } }
      },
    }
    const out = await runDialogScenario('file-picker', page({ trigger: { ok: true }, verify: { ok: true } }), s, {
      value: 'x', accept: 'Open', sleep: noSleep,
    })
    expect(out.ok).toBe(true)
    expect(polls).toBe(3)
  })
})
