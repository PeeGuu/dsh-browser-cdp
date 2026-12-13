// support-strip-wire.test.ts -- the notice has to actually reach the panel, and the words have to exist.
//
// WHY A SOURCE-LEVEL TEST. The strip is rendered inside the floating window's build closure, which needs
// a DOM and a live panel to execute. What can be pinned without one is the CHAIN, and the chain is where
// this feature actually breaks: a host that computes the notice but never ships it, a route that ships it
// but a client that never reads it, or a client that renders a key nobody translated. Each link is
// asserted separately so a break names its own file.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8')

const CLIENT = read('src/client/index.ts')
const SERVER = read('src/cast-server.ts')
const LOCALES = read('src/client/locales.ts')

describe('the chain from the host to the panel', () => {
  it('the route ships the notice on the answer the panel already polls', () => {
    expect(SERVER).toContain("import { supportNotice } from './support/support-notice.ts'")
    expect(SERVER).toContain('support: supportNotice()')
  })

  it('the panel consumes it at both places the handoff answer arrives', () => {
    // One for the 4s poll, one for the button's own round trip: a button click that dropped the notice
    // would leave the strip showing a stale verdict.
    const hits = CLIENT.match(/applySupport\(j\.support\)/g) ?? []
    expect(hits).toHaveLength(2)
    expect(CLIENT).toContain('const applySupport = (support: any) =>')
  })

  it('the strip is markup that can be shown and hidden, not just a class toggle', () => {
    expect(CLIENT).toContain('<div id="dsh-ego-support">')
    expect(CLIENT).toContain("panel.querySelector('#dsh-ego-support')")
    expect(CLIENT).toContain('#dsh-ego-support.show { display:flex; }')
    // Refused and allowed must LOOK different: a refusal is the case a watcher must not miss.
    expect(CLIENT).toContain('#dsh-ego-support.refused')
    expect(CLIENT).toContain("supportEl.classList.toggle('refused', active && support.ok === false)")
  })
})

describe('the words exist in both languages', () => {
  it('has an allowed and a refused sentence per language block', () => {
    for (const key of ['supportOk', 'supportRefused']) {
      const hits = LOCALES.match(new RegExp(`^\\s*${key}\\s*:`, 'gm')) ?? []
      expect(hits, `${key} must be translated in every block`).toHaveLength(2)
    }
  })

  it('keeps every placeholder the render passes, so no language shows a raw {braces}', () => {
    // The render supplies exactly these four; a translation that spells one differently renders literally.
    for (const key of ['supportOk', 'supportRefused']) {
      for (const param of key === 'supportOk' ? ['tool', 'caller', 'age'] : ['tool', 'caller', 'code']) {
        const line = LOCALES.split('\n').filter((l) => l.trim().startsWith(`${key}:`))
        expect(line.length).toBe(2)
        for (const l of line) expect(l).toContain(`{${param}}`)
      }
    }
  })
})

describe('one notice state, one window', () => {
  it('the panel never decides the notice expired on its own', () => {
    // The TTL lives in support-notice.ts. If the client grew its own copy, the two would drift and the
    // strip would outlive (or predecease) the host's answer.
    expect(CLIENT).not.toContain('SUPPORT_NOTICE_MS')
    expect(CLIENT).not.toContain('support/support-notice')
    expect(CLIENT).toContain('support.active')
  })
})
