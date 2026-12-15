// handoff-cli-advisory.test.ts -- a human takeover on a channel that CANNOT take input (task_35).
//
// The refusal is only honest where a person can really act. On ego-cli / tabbit-cli / headless the panel
// is a viewer, so a lease there must not stall the agent behind someone who has no way to drive. These
// assertions pin both halves: the call RUNS, and the result says why it was not held back.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EgoContext } from "../src/types.ts";
type CastCfg = Parameters<typeof initCastServer>[1];
type CastBridge = Parameters<typeof initCastServer>[2];
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { handoffAdvisoryNote, handoffEnforced, handoffGate, panelLease } from '../src/cast/handoff.ts'
import { createHandoffLease } from '../src/cast/handoff-lease.ts'

const HERE = dirname(fileURLToPath(import.meta.url))

process.env.EGO_LINUX_STATE_DIR = join(tmpdir(), `bcdp-handoff-cli-${Date.now()}`)

const { apply } = await import('../src/index.ts')
const { makeHarness } = await import('./_mount-harness.ts')
const { initCastServer, EGO_HANDOFF_ROUTE } = await import('../src/cast-server.ts')

beforeEach(() => panelLease.release())
afterEach(() => panelLease.release())

describe('which channels may enforce a takeover', () => {
  it('enforces only where the panel can inject input (the CDP channel)', () => {
    expect(handoffEnforced('cdp')).toBe(true)
    expect(handoffEnforced('CDP')).toBe(true)
    for (const kind of ['ego-cli', 'tabbit-cli', 'lightpanda', 'obscura']) expect(handoffEnforced(kind)).toBe(false)
    // Unknown/absent channel: do not refuse. A wrong refusal stalls the agent for no benefit.
    expect(handoffEnforced(undefined)).toBe(false)
    expect(handoffEnforced('')).toBe(false)
    expect(handoffEnforced('something-new')).toBe(false)
  })

  it('lets the call through when enforcement is off, even with a human holding the lease', () => {
    const lease = createHandoffLease()
    lease.acquire('human', { ttlMs: 45_000 })
    // Same lease, same tool: refused on cdp, allowed here.
    expect(handoffGate('bcdp_click', lease)).not.toBeNull()
    expect(handoffGate('bcdp_click', lease, { enforce: false })).toBeNull()
  })
})

describe('the advisory note', () => {
  it('says the call ran, names the channel, and never pretends it was queued', () => {
    const lease = createHandoffLease()
    lease.acquire('human', { ttlMs: 30_000 })
    const note = handoffAdvisoryNote('bcdp_click', 'ego-cli', lease)
    expect(note).not.toBeNull()
    expect(note).toContain('handoff_advisory')
    expect(note).toContain('ego-cli')
    expect(note).toContain('NOT blocked')
    // 30s 向上取整；把「排队/重放」明确否认，否则模型会等一个不存在的重试。
    expect(note).toContain('30s')
    expect(note).toMatch(/Nothing was queued/)
  })

  it('stays silent when nobody holds the page or the tool is exempt', () => {
    const lease = createHandoffLease()
    expect(handoffAdvisoryNote('bcdp_click', 'ego-cli', lease)).toBeNull()
    lease.acquire('human', { ttlMs: 30_000 })
    for (const name of ['bcdp_space', 'bcdp_status', 'bcdp_help']) expect(handoffAdvisoryNote(name, 'ego-cli', lease)).toBeNull()
  })
})

class MockRes {
  statusCode = 0
  body: unknown = null
  writeHead(code: number) { this.statusCode = code; return this }
  setHeader() {}
  end(chunk?: unknown) { if (chunk !== undefined) this.body = chunk }
  json() { return JSON.parse(String(this.body)) as Record<string, unknown> }
}

function mountRoutes() {
  const handlers: Record<string, (req: unknown, res: unknown) => Promise<void>> = {}
  const webServer = {
    register: (o: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }) => {
      handlers[o.path] = o.handler
      return () => {}
    },
  }
  const ctx = {
    get: (name: string) => (name === 'webServer' ? webServer : undefined),
    subprocess: { spawn: () => { throw new Error('no subprocess under test') } },
    effect: () => {},
    logger: { info: () => {}, warn: () => {} },
  } as unknown as EgoContext
  initCastServer(ctx, { captureBackend: 'auto', streamProfile: 'balanced' } as unknown as CastCfg, { onChange: () => () => {}, source: () => ({}) } as unknown as CastBridge, null)
  return handlers
}

const reqOf = (body: unknown) => ({
  method: 'POST',
  headers: { cookie: 'dsh-auth-abc=1' },
  async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) },
})

describe('a real CLI-channel tool call under a human lease', () => {
  it('returns a normal result carrying owner + lastHumanAt (task_36), and no note for an exempt tool', async () => {
    const routes = mountRoutes()
    const taken = new MockRes()
    await routes[EGO_HANDOFF_ROUTE](reqOf({ op: 'takeover', ttlMs: 60_000 }), taken)
    expect((taken.json().lease as { handoffActive: boolean }).handoffActive).toBe(true)

    const h = makeHarness()
    // The channel owns the call: ego-cli cannot take panel input, so the lease must not refuse.
    apply(h.ctx, { toolInjection: 'lazy', links: [{ id: 'cli', kind: 'ego-cli', label: 'ego', enabled: true, cliPath: '' }] } as never)
    // bcdp_space(op:'list') is answered on the host side (no engine, no page), so this asserts the RESULT
    // envelope rather than a browser's behaviour. It is also a gate-exempt tool: the ownership
    // fields must be there for every result, while the advisory note (which would be noise for a
    // read-only status) is not.
    const handle = h.handles.get('bcdp_space') as { execute: (a: Record<string, unknown>, e: unknown) => Promise<Record<string, unknown>> }
    // `op:'window'` without `headed` is answered entirely on the host side (a shape error), so this
    // asserts the RESULT envelope without needing a browser: 这是 hostExecute 这条 return 的证明。
    const out = await handle.execute({ op: 'window' }, {} as never)
    // 不是接管拒绝：那条路径会带 USER_CONTROLLING。这里只拒绝入参形状，说明调用照常进来了。
    expect(out.code).not.toBe('USER_CONTROLLING')
    expect(out.owner).toBe('human')
    expect(typeof out.lastHumanAt).toBe('number')
    expect(Number(out.lastHumanAt)).toBeGreaterThan(0)
    expect(out.handoffNote).toBeUndefined()
  })

  it('wraps both result-returning exits of the tool path in the ownership fields', () => {
    // 接线断言：租约字段必须落在「所有返回值」上，而不只是正常路径。两条 return 都在
    // execute 里，漏掉任何一条就等于半个契约。
    const src = readFileSync(join(HERE, '..', 'src', 'index.ts'), 'utf8')
    const wrapped = src.match(/return withHandoffFields\(/g) || []
    expect(wrapped.length).toBe(3)
    expect(src).toMatch(/withHandoffFields\(handoffNote, tabResult/)
    expect(src).toMatch(/withHandoffFields\(handoffNote, toolPayload\(result\)\)/)
    expect(src).toMatch(/withHandoffFields\(handoffNote, handled\)/)
    // 通道判定在调用点之前，否则 enforce 永远是默认值。
    expect(src).toMatch(/handoffGate\(opts\.name, panelLease, \{ enforce: handoffEnforced\(handoffKind\) \}\)/)
  })
})
