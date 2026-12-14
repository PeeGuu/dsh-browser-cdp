// handoff-gate.test.ts -- the lease, the panel route, and the refusal the model actually sees.
//
// The three layers are tested together on purpose: a lease nobody consults is decoration, and a gate
// that consults a DIFFERENT lease than the panel writes is worse than none (it would refuse calls during
// an unrelated session). One singleton, one refusal, one timing bound.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { EgoContext } from "../src/types.ts";
type CastCfg = Parameters<typeof initCastServer>[1];
type CastBridge = Parameters<typeof initCastServer>[2];
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { panelHandoff, handoffGate, handoffBanner, panelLease, HANDOFF_EXEMPT_TOOLS } from '../src/cast/handoff.ts'
import { createHandoffLease, HANDOFF_ACTIVE } from '../src/cast/handoff-lease.ts'

process.env.EGO_LINUX_STATE_DIR = join(tmpdir(), `bcdp-handoff-test-${Date.now()}`)

const { apply } = await import('../src/index.ts')
const { makeHarness } = await import('./_mount-harness.ts')
const { initCastServer, EGO_HANDOFF_ROUTE } = await import('../src/cast-server.ts')

beforeEach(() => panelLease.release())
afterEach(() => panelLease.release())

describe('panelHandoff verbs', () => {
  it('takeover holds the page, release gives it back, status reports it', () => {
    const lease = createHandoffLease({ now: () => 1_000 })
    const taken = panelHandoff('takeover', { ttlMs: 30_000 }, lease)
    expect(taken.status).toBe(200)
    expect((taken.payload.lease as { handoffActive: boolean }).handoffActive).toBe(true)

    const status = panelHandoff('status', {}, lease)
    expect(status.status).toBe(200)
    expect((status.payload.lease as { owner: string }).owner).toBe('human')

    const released = panelHandoff('release', {}, lease)
    expect((released.payload.lease as { owner: string }).owner).toBe('agent')
    expect((released.payload.lease as { handoffActive: boolean }).handoffActive).toBe(false)
  })

  it('refuses an unknown verb instead of guessing one', () => {
    const out = panelHandoff('steal', {}, createHandoffLease())
    expect(out.status).toBe(400)
    expect(String(out.payload.error)).toMatch(/takeover \| release \| status/)
  })

  it('renders a banner only while a person holds the page', () => {
    const lease = createHandoffLease()
    expect(handoffBanner(lease.status())).toBe('')
    lease.acquire('human', { ttlMs: 30_000 })
    expect(handoffBanner(lease.status())).toMatch(/A person is driving/)
  })
})

describe('handoffGate', () => {
  it('lets the exempt tools through and refuses the page-changing ones', () => {
    expect([...HANDOFF_EXEMPT_TOOLS].sort()).toEqual(['bcdp_help', 'bcdp_space', 'bcdp_status'])
    const lease = createHandoffLease()
    lease.acquire('human', { ttlMs: 60_000 })
    for (const name of HANDOFF_EXEMPT_TOOLS) expect(handoffGate(name, lease)).toBeNull()
    const refused = handoffGate('bcdp_click', lease)
    expect(refused?.code).toBe(HANDOFF_ACTIVE)
    // 剩余时间是从「此刻」算的，adopt 与断言之间会过去 1ms —— 断言区间而不是精确值，
    // 否则这条用例会在负载高的机器上随机变红（实测 59999 vs 60000）。
    expect(refused?.retryInMs).toBeGreaterThan(59_000)
    expect(refused?.retryInMs).toBeLessThanOrEqual(60_000)
    expect(refused?.text).toMatch(/handoff_active/) // the human-readable name survives next to the code
    // The text must name the way out, or the model retries forever.
    expect(refused?.text).toMatch(/takeover/)
  })

  it('refuses nothing when the agent owns the page', () => {
    expect(handoffGate('bcdp_click', createHandoffLease())).toBeNull()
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

function mountRoutes(): Record<string, (req: unknown, res: unknown) => Promise<void>> {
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

function reqOf(body: unknown) {
  return { method: 'POST', headers: { cookie: 'dsh-auth-abc=1' }, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)) } }
}

describe('the panel route and the tool gate share ONE lease', () => {
  it('takeover via HTTP makes a real tool call return handoff_active immediately', async () => {
    const routes = mountRoutes()
    const res = new MockRes()
    await routes[EGO_HANDOFF_ROUTE](reqOf({ op: 'takeover', ttlMs: 60_000 }), res)
    expect(res.statusCode).toBe(200)
    expect((res.json().lease as { handoffActive: boolean }).handoffActive).toBe(true)

    // The same singleton the route just wrote is the one the tool layer reads.
    const h = makeHarness()
    apply(h.ctx, { toolInjection: 'lazy' } as never)
    const handle = h.handles.get('bcdp_page_info') as { execute: (a: Record<string, unknown>, e: unknown) => Promise<Record<string, unknown>> }
    const started = Date.now()
    const out = await handle.execute({}, {} as never)
    const elapsed = Date.now() - started
    expect(out.ok).toBe(false)
    expect(out.code).toBe(HANDOFF_ACTIVE)
    // The pre-existing failure-code vocabulary, with its terminal retry advice: this is not a retry.
    expect(out.code).toBe('USER_CONTROLLING')
    expect(out.retry).toBe('never')
    expect(out.handoffActive).toBe(true)
    expect(typeof out.retryInMs).toBe('number')
    expect(String(out.text)).toMatch(/handoff_active/)
    // In-memory refusal: no launch, no page work, no queue. The budget the plan names is 50ms.
    expect(elapsed).toBeLessThan(50)
  })

  it('release via HTTP un-blocks the tool layer', async () => {
    const routes = mountRoutes()
    await routes[EGO_HANDOFF_ROUTE](reqOf({ op: 'takeover' }), new MockRes())
    const released = new MockRes()
    await routes[EGO_HANDOFF_ROUTE](reqOf({ op: 'release' }), released)
    expect((released.json().lease as { handoffActive: boolean }).handoffActive).toBe(false)
    expect(handoffGate('bcdp_click')).toBeNull()
  })
})
