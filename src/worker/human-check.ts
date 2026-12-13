// human-check.ts -- ONE definition of "a human is being asked to prove it", used by every probe.
//
// WHY THIS FILE EXISTS. Before it there were two probes with different answers: `src/captcha.ts` (which
// `browser_fetch` reads after a navigation) knew cloudflare but not slider walls, and the cast worker's
// inline `HUMAN_PROBE_JS` (which the watch panel reads every tick) recognised `#challenge-form` but called
// every text hit `captcha`. Two heuristics for one question means the panel and the tool can disagree
// about the same page, and whichever one the model sees first becomes "the truth". The tables live here
// once; both probes are generated from them; the panel probe adds only the frame fields it already
// reported (readyState / dpr / visibilityState).
//
// SEVEN KINDS, in the order a page reveals them:
//   recaptcha, hcaptcha, turnstile, cloudflare, geetest  -- challenge frames and their hostnames;
//   slider                                              -- a drag-to-verify wall with no vendor frame;
//   text                                                -- the generic "verify you are human" copy.
// `webdriver` is NOT a kind: it is a SIGNAL (the page can see it is automated) reported next to the
// verdict, because a page can be a fine page and still carry the trace.
//
// WHAT THIS DOES NOT DO: solve anything, click anything, or pause the agent. A detection is a report.
// The rule from findings.md stands -- no automatic pass-through, on any kind, at any confidence.
//
// THE MUTATION OBSERVER. A probe is a snapshot, and challenge frames routinely mount a beat AFTER first
// paint (Cloudflare swaps the page in; reCAPTCHA injects on scroll). The probe therefore leaves a
// window-scoped `__bcdpHuman` marker: the observer records the newest kind it saw and when, and the next
// probe returns that memory if it is fresh. No promise, no async evaluate, no polling loop of its own.

/** The seven challenge kinds. Stable strings: the panel and tool results group by them. */
export const HUMAN_CHECK_KINDS = ['recaptcha', 'hcaptcha', 'turnstile', 'cloudflare', 'geetest', 'slider', 'text'] as const
export type HumanCheckKind = (typeof HUMAN_CHECK_KINDS)[number]

/** Host suffix (and optional path hint) -> kind. Longest suffix wins, so `challenges.cloudflare.com`
 *  is not mistaken for `cloudflare.com`'s captcha endpoint. */
export const CHALLENGE_IFRAME_HOSTS: ReadonlyArray<{ host: string; path?: RegExp; kind: HumanCheckKind }> = [
  { host: 'google.com', path: /\/recaptcha\//i, kind: 'recaptcha' },
  { host: 'recaptcha.net', kind: 'recaptcha' },
  { host: 'hcaptcha.com', kind: 'hcaptcha' },
  { host: 'challenges.cloudflare.com', kind: 'turnstile' },
  { host: 'cloudflare.com', path: /cdn-cgi\/challenge-platform/i, kind: 'cloudflare' },
  { host: 'geetest.com', kind: 'geetest' },
  { host: 'geetest.cn', kind: 'geetest' },
]

/** Selector -> kind. Ordered: the first match decides, so the specific vendor widget wins over `#captcha`. */
export const CHALLENGE_SELECTORS: ReadonlyArray<{ selector: string; kind: HumanCheckKind }> = [
  { selector: '.g-recaptcha', kind: 'recaptcha' },
  { selector: '.h-captcha', kind: 'hcaptcha' },
  { selector: '.cf-turnstile', kind: 'turnstile' },
  { selector: '#challenge-form', kind: 'cloudflare' },
  { selector: '.challenge-form', kind: 'cloudflare' },
  { selector: '.geetest_holder', kind: 'geetest' },
  { selector: '[class*="geetest_slider"]', kind: 'slider' },
  { selector: '#nc_1_wrapper', kind: 'slider' },
  { selector: '.slider-verify', kind: 'slider' },
  { selector: '#captcha', kind: 'text' },
  { selector: '.captcha', kind: 'text' },
]

/** Body-text patterns. Tested in order; the drag/slider wording is the narrower class so it comes first. */
export const CHALLENGE_TEXT: ReadonlyArray<{ pattern: RegExp; kind: HumanCheckKind }> = [
  { pattern: /滑块|拖动滑块|slide to verify|drag the slider|complete the puzzle/i, kind: 'slider' },
  { pattern: /verify you are human|your activity looks unusual|i'?m not a robot|人机验证|安全验证|我是人类|验证码|请完成验证|captcha/i, kind: 'text' },
]

/** A page reduced to what the tables need. Built from a real DOM or a fake one (tests). */
export interface PageSnapshot {
  /** Every `<iframe>` src on the page. */
  iframeSrcs: string[]
  /** The first selector from CHALLENGE_SELECTORS that matched, with its markup. */
  selectorHit: { selector: string; html: string } | null
  /** Visible body text, already bounded by the caller. */
  bodyText: string
  /** `navigator.webdriver` -- a signal, never a kind. */
  webdriver: boolean
  userAgent: string
}

export interface HumanCheckResult {
  detected: boolean
  kind: HumanCheckKind | null
  /** Everything that contributed, in discovery order (evidence for a human reviewing the report). */
  signals: string[]
}

/** How much body text the tables look at. Unchanged from the probe that came before this file. */
export const BODY_TEXT_MAX = 120000

/** Host of an ABSOLUTE http(s) URL, or '' for anything else (a relative src is not a challenge host). */
export function hostOf(src: string): string {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(src)) return ''
  try {
    const url = new URL(src, 'https://invalid.test/')
    return url.hostname.toLowerCase()
  } catch {
    return ''
  }
}

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`)
}

/** The kind one iframe src announces, or null. */
export function kindOfIframe(src: string): HumanCheckKind | null {
  const host = hostOf(src)
  if (host === '') return null
  for (const entry of CHALLENGE_IFRAME_HOSTS) {
    if (!hostMatches(host, entry.host)) continue
    if (entry.path && !entry.path.test(src)) continue
    return entry.kind
  }
  return null
}

/** The kind a page snapshot supports. Pure: the same snapshot always yields the same verdict. */
export function detectHumanCheck(snapshot: PageSnapshot): HumanCheckResult {
  const signals: string[] = []

  // 1. A challenge frame. Its hostname is the strongest evidence there is.
  for (const src of snapshot.iframeSrcs) {
    const kind = kindOfIframe(src)
    if (kind !== null) {
      signals.push(`iframe:${kind}`)
      return { detected: true, kind, signals: finishSignals(signals, snapshot) }
    }
  }

  // 2. A widget marker in the page itself (no frame required: inline widgets exist).
  if (snapshot.selectorHit !== null) {
    signals.push(`selector:${snapshot.selectorHit.selector}`)
    const hit = CHALLENGE_SELECTORS.find((entry) => entry.selector === snapshot.selectorHit?.selector)
    return { detected: true, kind: hit?.kind ?? 'text', signals: finishSignals(signals, snapshot) }
  }

  // 3. The page says so in words: a drag wall first, then the generic wall.
  const text = snapshot.bodyText.slice(0, BODY_TEXT_MAX)
  for (const entry of CHALLENGE_TEXT) {
    if (entry.pattern.test(text)) {
      signals.push(`text:${entry.kind}`)
      return { detected: true, kind: entry.kind, signals: finishSignals(signals, snapshot) }
    }
  }

  // 4. Nothing challenged the visitor. A webdriver trace is still worth reporting: it tells the caller
  // the page can see what is driving it, which is what makes a wall appear later.
  return { detected: false, kind: null, signals: finishSignals(signals, snapshot) }
}

function finishSignals(signals: string[], snapshot: PageSnapshot): string[] {
  if (snapshot.webdriver) signals.push('webdriver')
  if (/headless/i.test(snapshot.userAgent)) signals.push('headless-ua')
  return signals
}

/**
 * Does this humanCheck answer mean a person must act? The ONE reading of the verdict, shared by the
 * page-info result and the tool layer, so "detected" and "needsHuman" can never disagree.
 *
 * WHY PAGE INFO REPORTS IT AT ALL (and why it does not pause anything): the panel already showed the
 * wall, but the model only sees it if the tool result says so, and `detected` next to a `kind` reads as
 * optional trivia. `needsHuman` names the consequence: the page will not go further without a person.
 * It is a REPORT -- no gate, no pause, no handoff. The call succeeds and the agent keeps working; the
 * model decides whether to ask the user.
 */
export function needsHumanFrom(humanCheck: unknown): boolean {
  if (humanCheck === null || typeof humanCheck !== 'object') return false
  return (humanCheck as { detected?: unknown }).detected === true
}

/** The minimal DOM surface `snapshotDom` reads. A fake object with these three methods is enough. */
export interface DomLike {
  querySelector(selector: string): { outerHTML?: string; textContent?: string } | null
  querySelectorAll(selector: string): ArrayLike<{ src?: string; getAttribute?: (name: string) => string | null }>
  body?: { innerText?: string } | null
  defaultView?: { navigator?: { webdriver?: boolean; userAgent?: string } } | null
}

/** Reduce a live (or fake) document to the snapshot the tables read. */
export function snapshotDom(doc: DomLike): PageSnapshot {
  const iframeSrcs: string[] = []
  const frames = doc.querySelectorAll('iframe')
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]
    const src = frame?.src ?? frame?.getAttribute?.('src') ?? ''
    if (typeof src === 'string' && src !== '') iframeSrcs.push(src)
  }
  let selectorHit: PageSnapshot['selectorHit'] = null
  for (const entry of CHALLENGE_SELECTORS) {
    const el = doc.querySelector(entry.selector)
    if (el === null) continue
    selectorHit = { selector: entry.selector, html: String(el.outerHTML ?? el.textContent ?? '') }
    break
  }
  const nav = doc.defaultView?.navigator
  return {
    iframeSrcs,
    selectorHit,
    bodyText: String(doc.body?.innerText ?? ''),
    webdriver: nav?.webdriver === true,
    userAgent: String(nav?.userAgent ?? ''),
  }
}

/**
 * The in-page probe, generated from the tables above so there is exactly one copy of each heuristic.
 *
 * Synchronous on purpose: the cast worker evaluates it with `awaitPromise: false` on every tick, and a
 * probe that could hang would hold that tick. The MutationObserver only RECORDS (`window.__bcdpHuman`)
 * and the next tick reads it -- the freshness window is generous because a challenge page is a page you
 * look at, not one you scroll through.
 */
export function buildHumanCheckProbe(): string {
  const tables = JSON.stringify({
    hosts: CHALLENGE_IFRAME_HOSTS.map((e) => ({ host: e.host, path: e.path ? e.path.source : null, flags: e.path ? e.path.flags : '', kind: e.kind })),
    selectors: CHALLENGE_SELECTORS.map((e) => ({ selector: e.selector, kind: e.kind })),
    text: CHALLENGE_TEXT.map((e) => ({ pattern: e.pattern.source, flags: e.pattern.flags, kind: e.kind })),
    max: BODY_TEXT_MAX,
  })
  return `(() => {
  const T = ${tables}
  const now = Date.now()
  const hostOf = (src) => { try { return new URL(src, 'https://invalid.test/').hostname.toLowerCase() } catch { return '' } }
  const kindOfSrc = (src) => {
    if (!src || src.indexOf('://') < 0) return null
    const host = hostOf(src)
    if (!host) return null
    for (const e of T.hosts) {
      if (host !== e.host && !host.endsWith('.' + e.host)) continue
      if (e.path && !new RegExp(e.path, e.flags).test(src)) continue
      return e.kind
    }
    return null
  }
  // The observer's memory wins when it is fresh: a wall that mounted between ticks is still a wall.
  const mem = window.__bcdpHuman
  const fresh = mem && Number.isFinite(mem.at) && now - mem.at <= 15000 ? mem : null
  const watch = () => {
    if (window.__bcdpHumanObserver || typeof MutationObserver !== 'function' || !document.documentElement) return
    const mark = (kind) => { window.__bcdpHuman = { kind: kind, at: Date.now() } }
    const scan = () => {
      for (const s of T.selectors) { try { if (document.querySelector(s.selector)) return s.kind } catch {} }
      return null
    }
    const obs = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes || []) {
        if (!n || n.nodeType !== 1) continue
        const tag = (n.tagName || '').toLowerCase()
        if (tag === 'iframe') { const k = kindOfSrc(n.getAttribute && n.getAttribute('src')); if (k) { mark(k); return } }
        const k = scan()
        if (k) { mark(k); return }
      }
    })
    try { obs.observe(document.documentElement, { childList: true, subtree: true }) } catch {}
    window.__bcdpHumanObserver = obs
  }
  const verdict = (kind) => {
    const s = []
    s.push(kind === 'text' || kind === 'slider' ? 'text:' + kind : 'iframes-or-selector:' + kind)
    if (navigator && navigator.webdriver === true) s.push('webdriver')
    if (/headless/i.test((navigator && navigator.userAgent) || '')) s.push('headless-ua')
    return { detected: true, kind: kind, signals: s }
  }
  if (fresh && fresh.kind) return verdict(fresh.kind)
  for (const f of document.querySelectorAll('iframe')) {
    const k = kindOfSrc(f && (f.getAttribute ? f.getAttribute('src') : f.src))
    if (k) { watch(); return verdict(k) }
  }
  for (const s of T.selectors) {
    let hit = null
    try { hit = document.querySelector(s.selector) } catch {}
    if (hit) { watch(); return verdict(s.kind) }
  }
  const text = String((document.body && document.body.innerText) || '').slice(0, T.max)
  for (const t of T.text) {
    if (new RegExp(t.pattern, t.flags).test(text)) { watch(); return verdict(t.kind) }
  }
  watch()
  const s = []
  if (navigator && navigator.webdriver === true) s.push('webdriver')
  if (/headless/i.test((navigator && navigator.userAgent) || '')) s.push('headless-ua')
  return { detected: false, kind: null, signals: s }
})()`
}

/** The probe for callers that only need `{detected, kind, signals}` (browser_fetch). */
export const HUMAN_CHECK_PROBE: string = buildHumanCheckProbe()

/**
 * The watch panel's probe: the same verdict plus the three frame fields it has always reported
 * (a page still loading looks dead; a background tab reports `hidden`). Spread, not merged into the
 * tables, so the panel's extra fields can never leak into the tool-layer verdict.
 */
export function buildSsrHumanProbe(): string {
  return `(() => {
  const readyState = document.readyState, dpr = (window.devicePixelRatio || 1), visibilityState = document.visibilityState
  const v = ${HUMAN_CHECK_PROBE}
  return { detected: v.detected, kind: v.kind, signals: v.signals, readyState: readyState, dpr: dpr, visibilityState: visibilityState }
})()`
}
