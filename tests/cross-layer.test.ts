// cross-layer.test.ts -- the browser half's side of the two-layer fence.
//
// The rule has to be the SAME one the desktop half applies (1200ms, one code, one source of truth: the
// other side's audit log). It is written twice because the two plugins ship separately; the cases below
// are deliberately the mirror of the desktop half's cases, so a divergence shows up as a red test on
// whichever side drifted rather than as a hole.
//
// The wiring assertions are here because the fence's whole value is that it runs BEFORE the tool does.
// A guard that is consulted after the click is a guard that has already failed.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CROSS_LAYER_CONFLICT,
  CROSS_LAYER_WRITES,
  crossLayerVerdict,
  DEFAULT_CONFLICT_WINDOW_MS,
  desktopAuditPath,
  readPeerActivity,
} from '../src/support/cross-layer.ts'
import { classifyFailure, hintFor, retryAdvice } from '../src/errors.ts'

const NOW = 1_000_000
const SRC = fileURLToPath(new URL('../src/index.ts', import.meta.url))

describe('the verdict', () => {
  it('refuses a write inside the window, naming the code and both numbers', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW - 250, now: NOW })
    expect(v.conflict).toBe(true)
    expect(v.code).toBe(CROSS_LAYER_CONFLICT)
    expect(v.ageMs).toBe(250)
    expect(v.windowMs).toBe(DEFAULT_CONFLICT_WINDOW_MS)
    expect(v.reason).toContain('250ms')
    expect(v.reason).toContain('Re-read the page')
  })

  it('allows work once the desktop half has been quiet past the window', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS - 1, now: NOW })
    expect(v.conflict).toBe(false)
    expect(v.code).toBe('')
  })

  it('the window edge is inclusive on both sides of the same number', () => {
    expect(crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS, now: NOW }).conflict).toBe(true)
    expect(crossLayerVerdict({ peerLastActivityAt: NOW - DEFAULT_CONFLICT_WINDOW_MS - 1, now: NOW }).conflict).toBe(false)
  })

  it('no timestamp is not a conflict: a rotated log must not disable the browser', () => {
    const peers: Array<number | null | undefined> = [null, undefined, 0, NaN]
    for (const peer of peers) {
      expect(crossLayerVerdict({ peerLastActivityAt: peer, now: NOW }).conflict).toBe(false)
    }
  })

  it('a future timestamp is clock skew, not a conflict', () => {
    const v = crossLayerVerdict({ peerLastActivityAt: NOW + 2_000, now: NOW })
    expect(v.conflict).toBe(false)
    expect(v.reason).toContain('skew')
  })
})

describe('reading the desktop half\'s log', () => {
  const fake = (text: string, exists = true) => ({
    existsSync: () => exists,
    readFileSync: () => text,
  })

  it('takes the newest row ts', () => {
    const text = `${JSON.stringify({ ts: 10 })}\n${JSON.stringify({ ts: 20 })}\n`
    expect(readPeerActivity('x', fake(text)).at).toBe(20)
  })

  it('skips a half-written last line', () => {
    expect(readPeerActivity('x', fake(`{"ts":42}\n{"ts":4`)).at).toBe(42)
  })

  it('answers null with a reason when the file is missing', () => {
    const out = readPeerActivity('x', fake('', false))
    expect(out.at).toBeNull()
    expect(out.why).toContain('does not exist')
  })

  it('never throws on an unreadable file', () => {
    const out = readPeerActivity('x', {
      existsSync: () => true,
      readFileSync: () => { throw new Error('EPERM') },
    })
    expect(out.at).toBeNull()
    expect(out.why).toContain('EPERM')
  })

  it('points at the desktop plugin\'s documented audit path', () => {
    // Both halves agree on the path, not on a protocol -- so the path itself is the contract.
    expect(desktopAuditPath({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }))
      .toBe(join('C:\\Users\\u\\AppData\\Local', 'wpm', 'audit.log'))
  })
})

describe('the fence covers writes, not reads', () => {
  it('includes the page-changing tools', () => {
    for (const t of ['bcdp_click', 'bcdp_type', 'bcdp_key', 'bcdp_navigate', 'bcdp_script', 'bcdp_upload', 'bcdp_space']) {
      expect(CROSS_LAYER_WRITES.has(t), `${t} must be fenced`).toBe(true)
    }
  })

  it('excludes the observation tools, because looking cannot disturb anything', () => {
    for (const t of ['bcdp_page_info', 'bcdp_snapshot', 'bcdp_status', 'bcdp_help', 'bcdp_doctor', 'bcdp_screenshot']) {
      expect(CROSS_LAYER_WRITES.has(t), `${t} must NOT be fenced`).toBe(false)
    }
  })
})

describe('the failure vocabulary knows the code', () => {
  it('classifies the refusal sentence as CROSS_LAYER_CONFLICT, ahead of the handoff words it may contain', () => {
    expect(classifyFailure('cross_layer_conflict: the desktop layer acted 200ms ago')).toBe('CROSS_LAYER_CONFLICT')
    // The reason text can mention the shared lease vocabulary; it must still classify as a conflict.
    expect(classifyFailure('the desktop layer acted 200ms ago during a handoff')).toBe('CROSS_LAYER_CONFLICT')
  })

  it('advises re-observing, never a plain retry', () => {
    expect(retryAdvice('CROSS_LAYER_CONFLICT')).toBe('reobserve')
    expect(hintFor('CROSS_LAYER_CONFLICT', 'x')).toContain('bcdp_page_info')
  })
})

describe('the wiring', () => {
  const index = readFileSync(SRC, 'utf8')

  it('the fence is consulted BEFORE the tool runs', () => {
    const fence = index.indexOf('const blocked = crossLayerFence(name)')
    const run = index.indexOf('return normalizeFailure(name, await (original as')
    expect(fence).toBeGreaterThan(0)
    expect(run).toBeGreaterThan(fence)
  })

  it('a blocked call is normalised like any other failure (four fields, not a throw)', () => {
    expect(index).toContain('return normalizeFailure(name, blocked)')
  })

  it('has an off switch and a window knob, and no hidden default beyond the pair', () => {
    expect(index).toContain("process.env.BCDP_CROSS_LAYER === '0'")
    expect(index).toContain('BCDP_CROSS_LAYER_WINDOW_MS')
  })
})
