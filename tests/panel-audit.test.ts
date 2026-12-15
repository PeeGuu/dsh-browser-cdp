// panel-audit.test.ts -- three branches, each one a failure this module exists to prevent.
//
//   1. the line shape (the field vocabulary two plugins share);
//   2. truncation (a target that is a whole document title would otherwise bloat every line);
//   3. a failed write (the action already happened -- reporting it as an error would be a lie).
import { describe, expect, it } from 'vitest'
import {
  appendPanelAudit,
  auditLine,
  auditOutcome,
  panelAuditPath,
  TARGET_MAX,
  type PanelAuditEntry,
} from '../src/cast/panel-audit'

const ENTRY: PanelAuditEntry = {
  ts: 1765088400000,
  actor: 'human',
  tool: 'bcdp_click',
  action: 'click',
  level: 2,
  door: 'cdp',
  effect: 'unverified',
  target: 'button[aria-label="Submit"]',
  payloadLen: 0,
}

describe('auditLine', () => {
  it('writes the agreed field set, in a stable order, as one line', () => {
    const line = auditLine(ENTRY, 1)
    expect(line).toBe(
      JSON.stringify({
        ts: 1765088400000,
        actor: 'human',
        tool: 'bcdp_click',
        action: 'click',
        level: 2,
        door: 'cdp',
        effect: 'unverified',
        target: 'button[aria-label="Submit"]',
        payloadLen: 0,
      }),
    )
    expect(line.includes('\n')).toBe(false)
  })

  it('stamps the writer clock when the caller has none', () => {
    const { ts: _ts, ...rest } = ENTRY
    expect(JSON.parse(auditLine(rest as PanelAuditEntry, 1234)).ts).toBe(1234)
  })

  it('defaults actor to human -- an unattributed write must not read as an agent action', () => {
    const { actor: _actor, ...rest } = ENTRY
    expect(JSON.parse(auditLine(rest as PanelAuditEntry, 1)).actor).toBe('human')
  })

  it('carries lengths, never content', () => {
    const parsed = JSON.parse(auditLine({ ...ENTRY, target: 'x', payloadLen: 42 }, 1))
    expect(parsed.payloadLen).toBe(42)
    const keys = Object.keys(parsed)
    expect(keys).not.toContain('text')
    expect(keys).not.toContain('value')
    expect(keys).not.toContain('content')
  })
})

describe('truncation', () => {
  it('clips a long target and says so with a marker', () => {
    const long = 'a'.repeat(TARGET_MAX + 50)
    const parsed = JSON.parse(auditLine({ ...ENTRY, target: long }, 1))
    expect(parsed.target.length).toBe(TARGET_MAX)
    expect(parsed.target.endsWith('…')).toBe(true)
    expect(parsed.target.startsWith('a'.repeat(TARGET_MAX - 1))).toBe(true)
  })

  it('leaves a short target byte-identical', () => {
    const short = 'a'.repeat(TARGET_MAX)
    expect(JSON.parse(auditLine({ ...ENTRY, target: short }, 1)).target).toBe(short)
  })
})

describe('appendPanelAudit', () => {
  it('writes to the plugin-owned path, and to the injected directory in tests', () => {
    const written: Array<[string, string]> = []
    const { ts: _ts, ...noTs } = ENTRY
    const res = appendPanelAudit(noTs as PanelAuditEntry, {
      dir: '/tmp/panel-test',
      now: () => 99,
      mkdir: () => {},
      append: (file, text) => { written.push([file, text]) },
    })
    expect(res.ok).toBe(true)
    expect(written.length).toBe(1)
    expect(written[0][0].endsWith('panel-audit.log')).toBe(true)
    expect(written[0][1].endsWith('\n')).toBe(true)
    expect(JSON.parse(written[0][1]).ts).toBe(99)
  })

  it('names the file this plugin owns, never the sibling plugin log', () => {
    const p = panelAuditPath('/home/example')
    expect(p.includes('dsh-browser-cdp')).toBe(true)
    expect(p.includes('panel-audit.log')).toBe(true)
    expect(p.includes('wpm')).toBe(false)
  })

  it('reports unlogged instead of throwing when the write fails', () => {
    const res = appendPanelAudit(ENTRY, {
      dir: '/tmp/panel-test',
      mkdir: () => {},
      append: () => { throw new Error('EACCES: read-only file system') },
    })
    expect(res.ok).toBe(false)
    expect(res.ok === false && res.unlogged).toBe(true)
    expect(auditOutcome(res)).toBe('unlogged')
  })

  it('survives a directory it cannot create', () => {
    const res = appendPanelAudit(ENTRY, {
      dir: '/tmp/panel-test',
      mkdir: () => { throw new Error('ENOSPC') },
      append: () => {},
    })
    expect(res.ok).toBe(false)
    expect(auditOutcome(res)).toBe('unlogged')
  })

  it('a successful write is reported as logged, without exposing the path', () => {
    const res = appendPanelAudit(ENTRY, { dir: '/tmp/panel-test', mkdir: () => {}, append: () => {} })
    expect(auditOutcome(res)).toBe('logged')
  })
})
