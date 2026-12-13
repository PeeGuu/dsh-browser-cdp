import { describe, expect, it } from 'vitest'
import { allRuntimes, runtimeOf } from '../src/runtime/backend-runtime.ts'
import { moliRuntime } from '../src/runtime/moli-runtime.ts'
import { createAttachCache, emptyAttachState } from '../src/cdp-targets.ts'

/**
 * Route A (findings §2.1) is encoded entirely in these flags: Moli scopes
 * browser state per SERVE PROCESS, so injecting the managed wsUrl is what keeps
 * one warm browser across tool calls — the opposite of obscura, where the same
 * injection would hand every call a blank browser. A regression here is silent
 * (tools still answer, just against a cold page), so it is pinned.
 */
describe('moli runtime capability flags', () => {
  it('is registered exactly once', () => {
    const kinds = allRuntimes().map((runtime) => runtime.kind)
    expect(kinds.filter((kind) => kind === 'moli')).toHaveLength(1)
    expect(runtimeOf('moli')).toBe(moliRuntime)
  })

  it('pins route A: inject the wsUrl, ride the ego runtime, no own executor', () => {
    expect(moliRuntime).toMatchObject({
      kind: 'moli',
      localOnly: true,
      ownsUserBrowser: false,
      usesCdpWorker: true,
      injectsEndpoint: true,
      supportsCookieBridge: true,
      channel: { frames: 'cdp-worker', tabbitInventory: false, egoRuntime: true, panelActions: false },
    })
    expect(moliRuntime.exec).toBeUndefined()
  })
})

describe('moli probe', () => {
  const moliLink = {
    id: 'm1',
    kind: 'moli' as const,
    label: 'Moli',
    enabled: true,
    note: '',
    servePath: '',
    storageDir: '',
    layout: 'lazy' as const,
  }

  it('refuses a link of another kind instead of probing it', async () => {
    const cache = createAttachCache()
    const out = await moliRuntime.probe({
      input: { targets: [], activeTargetId: '', mode: 'auto', cache },
      cache,
      suggested: { ...emptyAttachState(), mode: 'auto', status: 'idle' },
      link: { id: 'o1', kind: 'obscura', label: 'obscura', enabled: true, note: '', servePath: '', storageDir: '', stealth: true },
      now: () => 1,
    })
    expect(out).toMatchObject({ status: 'unreachable', code: 'runtime-kind-mismatch' })
  })

  it('publishes a structured failure (never throws, never silently ready) when moli is missing', async () => {
    const cache = createAttachCache()
    const out = await moliRuntime.probe({
      input: {
        targets: [],
        activeTargetId: '',
        mode: 'auto',
        cache,
        moliArgs: '',
        // No PATH hit, no install root: discovery must answer '' and the probe
        // must turn that into a code, not an exception.
        launcherIo: { exists: () => false, readFile: () => '', writeFile: () => undefined, removeFile: () => undefined },
      },
      cache,
      suggested: { ...emptyAttachState(), mode: 'auto', status: 'idle' },
      link: moliLink,
      now: () => 1,
    })
    expect(out).toMatchObject({ status: 'unreachable', code: 'binary-not-found', linkKind: 'moli' })
    expect(out.message).toContain('never downloads')
  })

  it('honours the layout from the link (mock is not a pixel engine)', async () => {
    // The launcher is the only place that turns layout into argv, and the probe
    // must forward it — a probe that always asked for the default would silently
    // hand a capability-limited serve to a screenshot.
    const seen: string[] = []
    const cache = createAttachCache()
    const out = await moliRuntime.probe({
      input: {
        targets: [],
        activeTargetId: '',
        mode: 'auto',
        cache,
        timeoutMs: 5,
        launcherIo: {
          exists: (p: string) => p === 'C:/moli.exe',
          readFile: () => '',
          writeFile: () => undefined,
          removeFile: () => undefined,
          isAlive: () => true,
          killTree: () => undefined,
          spawn: (_bin: string, args: readonly string[]) => { seen.push(...args); return { pid: 77 } },
          fetchVersion: async () => ({ ok: true }),
          now: (() => { let t = 0; return () => (t += 10) })(),
          sleep: async () => undefined,
          makePort: async () => 9555,
        },
      },
      cache,
      suggested: { ...emptyAttachState(), mode: 'auto', status: 'idle' },
      link: { ...moliLink, servePath: 'C:/moli.exe', layout: 'realtime' },
      now: () => 1,
    })
    expect(seen).toContain('--realtime')
    expect(seen).toContain('--profile-dir')
    // The endpoint probe cannot be reached in this fixture (no real serve), so
    // readiness stays honest — what matters here is the argv that was spawned.
    expect(out.status).toBe('unreachable')
  })
})
