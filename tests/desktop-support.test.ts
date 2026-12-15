// desktop-support.test.ts -- the narrow door to the desktop side.
//
// WHAT IS BEING PINNED. The support channel exists so a browser session can answer a native dialog
// without holding the whole desktop surface. Every test below is one promise that keeps it narrow:
//   1. the whitelist and the levels are COPIES of the wpm contract, checked against it (drift = red);
//   2. an action not on the list is refused before anything is spawned;
//   3. an action louder than the caller's ceiling is refused, and the answer says which numbers met;
//   4. a missing sidecar is a refusal the model can act on, not a throw and not a hang;
//   5. a real answer travels back with `via:"support"` and the caller stamped on it.
// The fake child process below is deliberately a real line protocol (newline JSON-RPC): the parts that
// break in production are the framing and the timeout, not the object graph.
import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_CEILING,
  DesktopSupport,
  policyVerdict,
  resolveBinary,
  SUPPORT_DENIED,
  SUPPORT_POLICY,
  SUPPORT_TOOLS,
  SUPPORT_UNAVAILABLE,
  unpackToolResult,
} from '../src/support/desktop-support.ts'

const WPM_SCHEMA = join(
  fileURLToPath(new URL('../../dsh-windows-parallel-mcp/src/schema/tools.json', import.meta.url)),
)

interface FakeChild extends EventEmitter {
  stdout: EventEmitter
  stdin: { write: (s: string) => boolean; writes: string[] }
  killed: boolean
  kill: () => void
}

/** A stand-in for `wpm-mcp`: answers initialize, then echoes whatever tool it was asked for. */
function fakeChild(answer?: (tool: string) => unknown): { child: FakeChild; sent: string[] } {
  const child = new EventEmitter() as FakeChild
  const sent: string[] = []
  child.stdout = new EventEmitter()
  child.stdin = {
    writes: sent,
    write(line: string) {
      sent.push(line)
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: { name?: string } }
      if (typeof msg.id !== 'number') return true // notifications get no answer
      const reply =
        msg.method === 'initialize'
          ? { id: msg.id, result: { protocolVersion: '2024-11-05', serverInfo: { name: 'fake-wpm' } } }
          : msg.method === 'tools/call'
            ? { id: msg.id, result: answer ? answer(msg.params?.name ?? '') : {} }
            : { id: msg.id, error: { message: 'method not found' } }
      setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify(reply) + '\n')))
      return true
    },
  }
  child.killed = false
  child.kill = () => {
    child.killed = true
  }
  return { child, sent }
}

function withFake(child: FakeChild, opts: Record<string, unknown> = {}) {
  const audits: unknown[] = []
  const support = new DesktopSupport({
    binary: 'C:\\fake\\wpm-mcp.exe',
    env: { PATH: '' },
    audit: (row) => audits.push(row),
    // The spawn signature is wider than this stub needs; the cast keeps the fake readable.
    spawn: (() => child) as unknown as typeof import('node:child_process').spawn,
    timeoutMs: 2000,
    ...opts,
  })
  return { support, audits }
}

describe('the whitelist is a copy of the wpm contract', () => {
  const hasSchema = existsSync(WPM_SCHEMA)
  const levels = hasSchema
    ? (() => {
        const schema = JSON.parse(readFileSync(WPM_SCHEMA, 'utf8')) as {
          tools: Array<{ name: string; worstLevel: number }>
        }
        return new Map(schema.tools.map((t) => [t.name, t.worstLevel]))
      })()
    : new Map<string, number>()

  it.skipIf(!hasSchema)('every whitelisted tool exists in wpm and carries the same loudest level', () => {
    for (const [tool, entry] of Object.entries(SUPPORT_TOOLS)) {
      expect(levels.has(tool), `${tool} is whitelisted but wpm does not have it`).toBe(true)
      expect(entry.worstLevel, `${tool} loudest level drifted from the wpm contract`).toBe(
        levels.get(tool),
      )
    }
  })

  it('keeps the four bulk/launch actions out, so a page cannot start programs or batch input', () => {
    for (const absent of ['wpm_launch', 'wpm_drag', 'wpm_mouse', 'wpm_sequence']) {
      expect(SUPPORT_TOOLS[absent], `${absent} must not be on the support whitelist`).toBeUndefined()
    }
  })
})

describe('the policy verdict', () => {
  it('refuses an action that is not on the whitelist, and names the ones that are', () => {
    const v = policyVerdict('wpm_launch', DEFAULT_CEILING)
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.refusal).toBe(SUPPORT_DENIED)
    expect(v.text).toContain('wpm_launch')
    expect(v.text).toContain('wpm_status')
  })

  it('refuses a raw keystroke under the default ceiling (L1 is louder than L2)', () => {
    const v = policyVerdict('wpm_key', DEFAULT_CEILING)
    expect(v.ok).toBe(false)
    if (v.ok) return
    expect(v.refusal).toBe(SUPPORT_POLICY)
    // Both numbers are in the answer: a refusal that hides the arithmetic cannot be argued with.
    expect(v.text).toContain('level 1')
    expect(v.text).toContain('ceiling 2')
  })

  it('allows the same keystroke when the caller has genuinely raised its own ceiling', () => {
    expect(policyVerdict('wpm_key', 1)).toEqual({ ok: true, worstLevel: 1 })
  })

  it('reads the level as loudness, not as permission: quiet reads pass every ceiling', () => {
    expect(policyVerdict('wpm_snapshot', 4).ok).toBe(true)
    expect(policyVerdict('wpm_snapshot', 1).ok).toBe(true)
    // ...and a click (worst 2) is louder than an L3 ceiling, so it is refused there.
    expect(policyVerdict('wpm_click', 3).ok).toBe(false)
  })
})

describe('finding the sidecar', () => {
  it('uses an explicit path as-is', () => {
    const r = resolveBinary({ PATH: '' }, 'C:\\tools\\wpm-mcp.exe')
    expect(r?.source).toBe('env')
    expect(r?.args).toEqual([])
  })

  it.skipIf(process.platform !== 'win32')('wraps a .cmd shim so Windows can run it', () => {
    const r = resolveBinary({ ComSpec: 'C:\\WINDOWS\\system32\\cmd.exe' }, 'C:\\npm\\wpm-mcp.cmd')
    expect(r?.command).toBe('C:\\WINDOWS\\system32\\cmd.exe')
    expect(r?.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
  })

  it('finds it on PATH', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wpm-bin-'))
    const exe = join(dir, process.platform === 'win32' ? 'wpm-mcp.exe' : 'wpm-mcp')
    writeFileSync(exe, '#!/bin/sh\n')
    const r = resolveBinary({ PATH: dir })
    expect(r?.command).toBe(exe)
  })

  it('answers null for an empty PATH, which the channel turns into support_unavailable', () => {
    expect(resolveBinary({ PATH: '' })).toBeNull()
  })
})

describe('calling through the channel', () => {
  it('refuses a non-whitelisted tool without spawning anything', async () => {
    const { support, audits } = withFake(fakeChild().child, { spawn: () => {
      throw new Error('must not spawn for a refused tool')
    } })
    const res = await support.call({ tool: 'wpm_launch', args: { target: 'cmd.exe' } })
    expect(res.ok).toBe(false)
    expect(res.refusal).toBe(SUPPORT_DENIED)
    expect(res.via).toBe('support')
    expect(audits).toHaveLength(1)
    support.close()
  })

  it('reports support_unavailable when no sidecar can be found', async () => {
    const support = new DesktopSupport({ env: { PATH: '' } })
    const res = await support.call({ tool: 'wpm_status' })
    expect(res.ok).toBe(false)
    expect(res.refusal).toBe(SUPPORT_UNAVAILABLE)
    expect(String(res.text)).toContain('DSH_WPM_MCP')
    support.close()
  })

  it('carries a real answer back, stamped with via and the caller', async () => {
    const { child } = fakeChild(() => ({
      content: [{ type: 'text', text: 'windows ok: 3 window(s)' }],
      structuredContent: { action: 'windows', ok: true },
    }))
    const { support, audits } = withFake(child, { caller: 'bcdp_dialog', origin: 'bcdp_space', reason: 'file picker' })
    const res = await support.call({ tool: 'wpm_windows', args: {} })
    expect(res.ok).toBe(true)
    expect(res.via).toBe('support')
    expect(res.caller).toBe('bcdp_dialog')
    expect(res.origin).toBe('bcdp_space')
    expect(res.reason).toBe('file picker')
    expect(res.text).toBe('windows ok: 3 window(s)')
    expect(res.data).toEqual({ action: 'windows', ok: true })

    // One audit row per call, and it records the budget that was spent.
    expect(audits).toHaveLength(1)
    const row = audits[0] as { tool: string; ceiling: number; ok: boolean; worstLevel: number }
    expect(row).toMatchObject({ tool: 'wpm_windows', ceiling: DEFAULT_CEILING, ok: true, worstLevel: 4 })

    // A second call reuses the same process: one handshake, not one per call.
    const again = await support.call({ tool: 'wpm_status' })
    expect(again.ok).toBe(true)
    const initializes = child.stdin.writes.filter((l) => l.includes('"initialize"'))
    expect(initializes).toHaveLength(1)
    expect(audits).toHaveLength(2)
    support.close()
    expect(child.killed).toBe(true)
  })

  it('refuses an L1 request under an L2 ceiling WITHOUT spawning, and names both numbers', async () => {
    // task_47, at the channel: asking someone else to press the key must not widen the caller's policy.
    let spawned = 0
    const { support, audits } = withFake(fakeChild().child, {
      spawn: () => {
        spawned += 1
        throw new Error('must not spawn for a policy refusal')
      },
    })
    const res = await support.call({ tool: 'wpm_key', args: { key: 'Enter' } })
    expect(spawned).toBe(0)
    expect(res.ok).toBe(false)
    expect(res.refusal).toBe('policy_denied')
    expect(String(res.text)).toContain('level 1')
    expect(String(res.text)).toContain('ceiling 2')
    expect(audits).toHaveLength(1)
    support.close()
  })

  it('surfaces a sidecar error as support_failed, not as a throw', async () => {
    const { child } = fakeChild(() => ({ content: [{ type: 'text', text: 'x' }], isError: true }))
    const { support } = withFake(child)
    const res = await support.call({ tool: 'wpm_snapshot' })
    expect(res.ok).toBe(false)
    expect(res.refusal).toBe('support_failed')
    support.close()
  })

  it('times out into support_failed instead of hanging the tool call', async () => {
    const child = new EventEmitter() as FakeChild
    child.stdout = new EventEmitter()
    child.stdin = { write: () => true, writes: [] } // never answers -- not even initialize
    child.kill = () => {}
    const support = new DesktopSupport({
      binary: 'C:\\fake\\wpm-mcp.exe',
      env: { PATH: '' },
      spawn: (() => child) as unknown as typeof import('node:child_process').spawn,
      timeoutMs: 40,
    })
    const res = await support.call({ tool: 'wpm_status' })
    expect(res.ok).toBe(false)
    expect(res.refusal).toBe(SUPPORT_UNAVAILABLE) // the handshake never completed
    support.close()
  })
})

describe('unpacking an MCP tool result', () => {
  it('joins text parts and keeps the structured payload', () => {
    const out = unpackToolResult({
      content: [
        { type: 'text', text: 'a' },
        { type: 'text', text: 'b' },
      ],
      structuredContent: { ok: true },
    })
    expect(out).toEqual({ text: 'a\nb', data: { ok: true }, isError: false })
  })

  it('treats a missing result as empty rather than throwing', () => {
    expect(unpackToolResult(undefined)).toEqual({ text: '', data: undefined, isError: false })
  })
})
