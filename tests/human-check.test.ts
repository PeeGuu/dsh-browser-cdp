// human-check.test.ts -- one set of tables, two probes, seven kinds, and the clean page.
//
// The point of this suite is that the heuristics can be tested WITHOUT a browser: the snapshot is a
// plain object, so a fake DOM is enough to prove (a) each kind is reachable, (b) a clean page is not
// accused, and (c) the generated in-page probe agrees with the TypeScript that generated it.
import { describe, expect, it } from 'vitest'
import {
  buildHumanCheckProbe,
  buildSsrHumanProbe,
  CHALLENGE_IFRAME_HOSTS,
  CHALLENGE_SELECTORS,
  CHALLENGE_TEXT,
  detectHumanCheck,
  hostOf,
  HUMAN_CHECK_KINDS,
  HUMAN_CHECK_PROBE,
  kindOfIframe,
  snapshotDom,
  type PageSnapshot,
} from '../src/worker/human-check.ts'

const CLEAN: PageSnapshot = { iframeSrcs: [], selectorHit: null, bodyText: 'hello', webdriver: false, userAgent: 'Mozilla/5.0 Chrome/120' }

/** A document-shaped object: enough for snapshotDom AND for the generated probe. */
function fakeDom(opts: { iframes?: string[]; hit?: string; text?: string; webdriver?: boolean; ua?: string } = {}) {
  const frames = (opts.iframes ?? []).map((src) => ({ src, getAttribute: (n: string) => (n === 'src' ? src : null) }))
  return {
    querySelectorAll: (selector: string) => (selector === 'iframe' ? frames : []),
    querySelector: (selector: string) => (opts.hit === selector ? { outerHTML: `<div class="${selector}"></div>` } : null),
    body: { innerText: opts.text ?? '' },
    documentElement: {},
    defaultView: { navigator: { webdriver: opts.webdriver === true, userAgent: opts.ua ?? 'Mozilla/5.0 Chrome/120' } },
  }
}

/** Evaluate the generated probe against a fake window/document, exactly as a page would run it. */
function runProbe(dom: ReturnType<typeof fakeDom>): { detected: boolean; kind: string | null; signals: string[] } {
  const fn = new Function('window', 'document', 'navigator', 'MutationObserver', `return ${HUMAN_CHECK_PROBE}`)
  return fn({}, dom, dom.defaultView.navigator, undefined) as { detected: boolean; kind: string | null; signals: string[] }
}

describe('the seven kinds', () => {
  const cases: Array<{ kind: string; snapshot: PageSnapshot }> = [
    { kind: 'recaptcha', snapshot: { ...CLEAN, iframeSrcs: ['https://www.google.com/recaptcha/api2/anchor?k=x'] } },
    { kind: 'hcaptcha', snapshot: { ...CLEAN, iframeSrcs: ['https://newassets.hcaptcha.com/captcha/v1'] } },
    { kind: 'turnstile', snapshot: { ...CLEAN, iframeSrcs: ['https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile'] } },
    { kind: 'cloudflare', snapshot: { ...CLEAN, iframeSrcs: ['https://www.cloudflare.com/cdn-cgi/challenge-platform/h/b/orchestrate/jsch'] } },
    { kind: 'geetest', snapshot: { ...CLEAN, iframeSrcs: ['https://static.geetest.com/static/tools/gt.html'] } },
    { kind: 'slider', snapshot: { ...CLEAN, selectorHit: { selector: '#nc_1_wrapper', html: '' } } },
    { kind: 'slider', snapshot: { ...CLEAN, bodyText: '请拖动滑块完成拼图' } },
    { kind: 'text', snapshot: { ...CLEAN, selectorHit: { selector: '#captcha', html: '' } } },
    { kind: 'text', snapshot: { ...CLEAN, bodyText: 'Please verify you are human to continue' } },
  ]

  it('names each of them from a snapshot', () => {
    for (const c of cases) {
      const result = detectHumanCheck(c.snapshot)
      expect(result.detected, JSON.stringify(c.snapshot)).toBe(true)
      expect(result.kind).toBe(c.kind)
    }
  })

  it('covers exactly the declared kinds (the list is the contract)', () => {
    const seen = new Set(cases.map((c) => c.kind))
    expect([...HUMAN_CHECK_KINDS].sort()).toEqual([...seen].sort())
  })

  it('agrees with the generated probe, case for case', () => {
    const probes: Array<{ kind: string; dom: ReturnType<typeof fakeDom> }> = [
      { kind: 'recaptcha', dom: fakeDom({ iframes: ['https://www.google.com/recaptcha/api2/anchor'] }) },
      { kind: 'hcaptcha', dom: fakeDom({ iframes: ['https://newassets.hcaptcha.com/captcha/v1'] }) },
      { kind: 'turnstile', dom: fakeDom({ iframes: ['https://challenges.cloudflare.com/turnstile'] }) },
      { kind: 'cloudflare', dom: fakeDom({ iframes: ['https://www.cloudflare.com/cdn-cgi/challenge-platform/x'] }) },
      { kind: 'geetest', dom: fakeDom({ iframes: ['https://static.geetest.com/tools/gt.html'] }) },
      { kind: 'slider', dom: fakeDom({ hit: '#nc_1_wrapper' }) },
      { kind: 'text', dom: fakeDom({ hit: '#captcha' }) },
      { kind: 'text', dom: fakeDom({ text: 'verify you are human' }) },
    ]
    for (const p of probes) expect(runProbe(p.dom).kind, JSON.stringify(p.dom)).toBe(p.kind)
  })
})

describe('the clean page', () => {
  it('is not accused, and reports no signals either', () => {
    expect(detectHumanCheck(CLEAN)).toEqual({ detected: false, kind: null, signals: [] })
    expect(runProbe(fakeDom({ text: 'just an article' }))).toEqual({ detected: false, kind: null, signals: [] })
  })

  it('reports a webdriver trace WITHOUT calling it a challenge', () => {
    // The page can see what is driving it; that is worth saying, but it is not a wall.
    const result = detectHumanCheck({ ...CLEAN, webdriver: true })
    expect(result.detected).toBe(false)
    expect(result.kind).toBeNull()
    expect(result.signals).toContain('webdriver')
  })

  it('reports a headless user agent next to a detection', () => {
    const result = detectHumanCheck({ ...CLEAN, bodyText: '人机验证', userAgent: 'HeadlessChrome/120' })
    expect(result.kind).toBe('text')
    expect(result.signals).toEqual(['text:text', 'headless-ua'])
  })
})

describe('tables', () => {
  it('parses hosts and ignores garbage', () => {
    expect(hostOf('https://www.Google.com/x')).toBe('www.google.com')
    expect(hostOf('not a url')).toBe('')
    expect(kindOfIframe('https://recaptcha.net/recaptcha/api.js')).toBe('recaptcha')
    expect(kindOfIframe('https://example.test/ok.html')).toBeNull()
  })

  it('does not mistake a plain cloudflare.com page for a challenge', () => {
    // The host alone is not a challenge: only the challenge-platform path is.
    expect(kindOfIframe('https://www.cloudflare.com/privacypolicy/')).toBeNull()
    expect(kindOfIframe('https://www.cloudflare.com/cdn-cgi/challenge-platform/x')).toBe('cloudflare')
  })

  it('keeps the selector and text tables ordered from specific to generic', () => {
    expect(CHALLENGE_SELECTORS[0].kind).toBe('recaptcha')
    expect(CHALLENGE_SELECTORS[CHALLENGE_SELECTORS.length - 1].kind).toBe('text')
    expect(CHALLENGE_TEXT[0].kind).toBe('slider')
    expect(CHALLENGE_TEXT[1].kind).toBe('text')
    expect(CHALLENGE_IFRAME_HOSTS.length).toBeGreaterThan(4)
  })
})

describe('snapshotDom', () => {
  it('reads iframes, the first matching selector and the navigator trace', () => {
    const snap = snapshotDom(fakeDom({ iframes: ['https://x.test/a'], hit: '.g-recaptcha', text: 'hi', webdriver: true }) as never)
    expect(snap.iframeSrcs).toEqual(['https://x.test/a'])
    expect(snap.selectorHit?.selector).toBe('.g-recaptcha')
    expect(snap.bodyText).toBe('hi')
    expect(snap.webdriver).toBe(true)
  })

  it('reports a clean document as clean', () => {
    const snap = snapshotDom(fakeDom({ text: 'nothing here' }) as never)
    expect(snap.selectorHit).toBeNull()
    expect(detectHumanCheck(snap).detected).toBe(false)
  })
})

describe('the two probes', () => {
  it('the panel probe keeps the three frame fields and adds the verdict', () => {
    const dom = fakeDom({}
    )
    dom.documentElement = {} as never
    const fn = new Function('window', 'document', 'navigator', 'MutationObserver', `return ${buildSsrHumanProbe()}`)
    const out = fn({}, { ...dom, readyState: 'complete', visibilityState: 'visible' }, dom.defaultView.navigator, undefined) as Record<string, unknown>
    expect(out.detected).toBe(false)
    expect(out.readyState).toBe('complete')
    expect(out.visibilityState).toBe('visible')
    expect(out.dpr).toBe(1)
  })

  it('is generated, not hand-written: the tables appear in the source string', () => {
    // If someone edits the probe by hand, this breaks -- the point of generating it.
    const probe = buildHumanCheckProbe()
    // JSON.stringify escapes quotes, so compare against the embedded form.
    for (const entry of CHALLENGE_SELECTORS) expect(probe.includes(JSON.stringify(entry.selector).slice(1, -1))).toBe(true)
    expect(probe.includes('MutationObserver')).toBe(true)
    expect(probe.includes('__bcdpHuman')).toBe(true)
  })
})
