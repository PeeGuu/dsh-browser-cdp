/**
 * gap-runtime-b —— runtime 层的 B 组补测（test-shadow 列出的 4 个 runtime 文件）。
 *
 * 为什么要测：每个 runtime 的 probe() 都是"把后端能不能用"翻译成一条 attach
 * 缓存行的唯一地方。判错一位的后果不是崩溃而是**面板说谎**：坏的端点显示 ready，
 * 缺的 CLI 显示 unreachable。这里逐个钉住错 kind / 缺 IO / 探活成功-失败三条路径。
 */
import { describe, it, expect } from 'vitest'
import { createAttachCache, emptyAttachState } from '../src/cdp-targets.ts'
import type { AttachCache, RefreshInput } from '../src/cdp-targets.ts'
import type { BrowserLink } from '../src/types.ts'
import type { ProbeContext } from '../src/runtime/backend-runtime.ts'
import { cdpRuntime } from '../src/runtime/cdp-runtime.ts'
import { egoCliRuntime } from '../src/runtime/ego-cli-runtime.ts'
import { lightpandaRuntime } from '../src/runtime/lightpanda-runtime.ts'
import { tabbitRuntime, setTabbitExecutor } from '../src/runtime/tabbit-runtime.ts'

const NOW = 1_700_000_000_000

function ctx(link: BrowserLink, input: Partial<RefreshInput> = {}, cache: AttachCache = createAttachCache()): ProbeContext {
  return {
    input: { targets: [link], activeTargetId: link.id, mode: 'local', timeoutMs: 50, ...input },
    cache,
    suggested: emptyAttachState(),
    link,
    now: () => NOW,
  }
}

const link = (patch: Record<string, unknown>): BrowserLink => ({ id: 'l1', ...patch }) as BrowserLink

describe('cdp-runtime：远端端点探活', () => {
  it('错 kind 直接判 unreachable，而不是去探一个不该探的端点', async () => {
    const out = await cdpRuntime.probe(ctx(link({ kind: 'tabbit-cli', endpoint: 'http://127.0.0.1:1' })))
    expect(out.status).toBe('unreachable')
    expect(out.code).toBe('runtime-kind-mismatch')
  })

  it('端点答 webSocketDebuggerUrl → ready 且来源标记为 remote', async () => {
    const out = await cdpRuntime.probe(
      ctx(
        link({ kind: 'cdp', endpoint: 'http://127.0.0.1:9777' }),
        {
          fetchVersion: async () => ({
            ok: true,
            status: 200,
            json: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9777/devtools/browser/abc' }),
          }),
        },
      ),
    )
    expect(out.status).toBe('ready')
    expect(out.endpointSource).toBe('remote')
    expect(out.wsUrl).toBe('ws://127.0.0.1:9777/devtools/browser/abc')
    expect(out.resolvedAt).toBe(NOW)
    // 真实 CDP page target id 在探测期不可知，必须留空交给 worker 选页
    expect(out.targetId).toBe('')
  })

  it('端点不通且未开本地兜底 → unreachable，且不冒充本地启动', async () => {
    const out = await cdpRuntime.probe(
      ctx(link({ kind: 'cdp', endpoint: 'http://127.0.0.1:9777' }), {
        fetchVersion: async () => {
          throw new Error('ECONNREFUSED')
        },
      }),
    )
    expect(out.status).toBe('unreachable')
    expect(out.wsUrl).toBe('')
    expect(out.endpointSource).not.toBe('local-fallback')
    expect(out.code).not.toBe('')
  })
})

describe('ego-cli-runtime：本地 CLI 的 ready 判定', () => {
  it('错 kind 判 unreachable', async () => {
    const out = await egoCliRuntime.probe(ctx(link({ kind: 'cdp', endpoint: 'http://x' })))
    expect(out.code).toBe('runtime-kind-mismatch')
  })

  it('宿主没交 CLI IO 时显式报 cli-io-missing，而不是假装浏览器不通', async () => {
    const out = await egoCliRuntime.probe(ctx(link({ kind: 'ego-cli', cliPath: 'ego' })))
    expect(out.status).toBe('unreachable')
    expect(out.code).toBe('cli-io-missing')
    expect(out.ownsBrowser).toBe(true)
    expect(out.endpoint).toBe('')
  })

  it('本地通道的声明面：不发端点、用 CLI 轮询取帧、独占用户浏览器', () => {
    expect(egoCliRuntime.localOnly).toBe(true)
    expect(egoCliRuntime.ownsUserBrowser).toBe(true)
    expect(egoCliRuntime.injectsEndpoint).toBe(false)
    expect(egoCliRuntime.usesCdpWorker).toBe(false)
    expect(egoCliRuntime.channel).toEqual({
      frames: 'ego-cli-poll',
      tabbitInventory: false,
      egoRuntime: true,
      panelActions: true,
    })
  })
})

describe('lightpanda-runtime：受管 serve 的失败面', () => {
  it('错 kind 判 unreachable', async () => {
    const out = await lightpandaRuntime.probe(ctx(link({ kind: 'cdp', endpoint: 'http://x' })))
    expect(out.code).toBe('runtime-kind-mismatch')
  })

  it('serve 起不来时发布结构化失败，而不是静默 ready', async () => {
    const out = await lightpandaRuntime.probe(
      ctx(link({ kind: 'lightpanda', servePath: 'C:/missing/lightpanda.exe' }), {
        launcherIo: {
          // 让 win32 分支也选中可执行体（wsl.exe），从而两端都走到 spawn 抛错这条路径
          exists: (p: string) => p === 'C:/Windows/System32/wsl.exe',
          readFile: () => '',
          writeFile: () => {},
          removeFile: () => {},
          isAlive: () => false,
          killTree: () => {},
          spawn: () => {
            throw new Error('spawn refused')
          },
          fetchVersion: async () => ({ ok: false }),
          now: () => 1,
          sleep: async () => {},
          makePort: async () => 9336,
        },
      }),
    )
    expect(out.status).toBe('unreachable')
    expect(out.wsUrl).toBe('')
    // spawn 抛错必须发布结构化 spawn-failed，而不是静默 ready 或抛出
    expect(out.code).toBe('spawn-failed')
    expect(out.linkKind).toBe('lightpanda')
    expect(out.endpointSource).toBeUndefined()
  })

  it('能力声明：注入端点、但不谎称支持 cookie bridge', () => {
    expect(lightpandaRuntime.injectsEndpoint).toBe(true)
    expect(lightpandaRuntime.usesCdpWorker).toBe(true)
    // Phase 0 未验证 Storage.getCookies，声明必须保持 false（翻了就是假绿）
    expect(lightpandaRuntime.supportsCookieBridge).toBe(false)
    expect(lightpandaRuntime.channel.frames).toBe('cdp-worker')
  })
})

describe('tabbit-runtime：宿主探活回调的三种形态', () => {
  const tabbit = () => link({ kind: 'tabbit-cli', cliPath: 'tabbit' })

  it('宿主未接回调 → 沿用历史假设 ready（不凭空造失败）', async () => {
    const out = await tabbitRuntime.probe(ctx(tabbit()))
    expect(out.status).toBe('ready')
    expect(out.message).toBe('tabbit-cli ready')
  })

  it('回调报 ok → ready 并标 cli 来源；报失败 → unreachable 带 code', async () => {
    const ok = await tabbitRuntime.probe(
      ctx(tabbit(), { tabbitProbe: () => ({ ok: true, cliPath: 'C:/tabbit.exe' }) }),
    )
    expect(ok.status).toBe('ready')
    expect(ok.endpointSource).toBe('cli')
    expect(ok.cliPath).toBe('C:/tabbit.exe')

    const bad = await tabbitRuntime.probe(
      ctx(tabbit(), { tabbitProbe: () => ({ ok: false, code: 'tabbit-missing', message: 'no CLI' }) }),
    )
    expect(bad.status).toBe('unreachable')
    expect(bad.code).toBe('tabbit-missing')
    expect(bad.endpointSource).toBeUndefined()
  })

  it('exec 未注入时返回 null（调用方走共享工具路径），注入后原样转发', async () => {
    setTabbitExecutor(null)
    expect(await tabbitRuntime.exec!({ tool: 'bcdp_click', args: {}, task: 't' })).toBeNull()

    const seen: string[] = []
    setTabbitExecutor(async (req) => {
      seen.push(req.tool + ':' + req.task)
      return { ok: true }
    })
    expect(await tabbitRuntime.exec!({ tool: 'bcdp_tab', args: {}, task: 's1' })).toEqual({ ok: true })
    expect(seen).toEqual(['bcdp_tab:s1'])
    setTabbitExecutor(null)
  })
})
