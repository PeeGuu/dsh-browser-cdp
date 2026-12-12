/**
 * src/toolSink.ts — 工具注册面的**三路分派**（把「可见性怎么收窄」从注册调用里抽出来）。
 *
 * 宿主在 0.2.3-alpha.3 换掉了注册面（2026-12-13 七 tag 复核）：
 *
 *   A: register(def,{when})         >= 0.2.2-alpha.2   宿主逐 agent/逐 step 求值 -> mode=when
 *   B: include(registry)            >= 0.2.3-alpha.3   AgentToolRegistry.set + include -> mode=registry
 *   C: 都没有                        <  0.2.2-alpha.2   无收窄手段（实例级全量） -> mode=legacy
 *
 * 为什么不是「有 include 就用 include」：A 比 B 更细（逐 step 而非逐 agent），过渡型宿主上
 * 两者可能同时成立，此时 A 优先。为什么不是「没有 when 就叫 legacy」：0.2.3-alpha.3+ 上
 * `when` 不存在是**正常的**，把它当成降级会让 37 个工具在每个 agent 上都常驻——正是这次要修的回归。
 *
 * 失败方向：B 的 pipeline 解析不到 -> 退回 C 并 warn 一次（绝不静默）；
 * set() 抛错（cannot add unregistered）-> 该 agent 记为全量可见（fail-open）并 warn 一次，
 * 绝不把异常抛回宿主、打断装配。
 */
import { createRequire } from 'node:module'

/** 宿主 ctx.tools 的最小结构面（结构型：不 import cordis / dsh-tools 值）。 */
export interface SinkTools {
  /** 注册一个定义。0.2.3-alpha.3+ 只接受一个参数；A 路径才接受 options。 */
  register(tool: unknown, options?: unknown): () => void
  /** 把一个注册表并入本作用域（0.2.3-alpha.3+）。 */
  include?(registry: unknown): () => void
  /** when 的同批判据之一（可缺省）。 */
  resolve?: unknown
}

/** AgentToolRegistry 的最小结构面。 */
export interface ScopedRegistry {
  register(tool: unknown): () => void
  get(name: string, scope?: unknown): unknown
  getAll(scope?: unknown): readonly { name?: string }[]
  set(agent: unknown, names: readonly string[]): void
}

/** 测试可注入的注册表加载器；默认走 {@link loadPipelineRegistry}。 */
export type RegistryLoader = (ctx: SinkCtx) => ScopedRegistry | undefined

/** sink 需要的宿主上下文（结构型）。 */
export interface SinkCtx {
  tools: SinkTools
  logger?: { warn?(message: unknown, ...args: unknown[]): void }
  on?(event: string, listener: (payload: unknown) => void): (() => void) | undefined
  effect?(dispose: () => unknown): unknown
}

/** bcdp_status / doctor 用的模式串。 */
export type ToolSinkMode = 'when' | 'registry' | 'legacy'

export interface ToolSink {
  readonly mode: ToolSinkMode
  /** 注册一个工具定义；A 路径带 when，B/C 路径忽略它（收窄由 sync 负责）。 */
  register(tool: unknown, when?: unknown): () => void
  /** B 路径：把内部注册表接进宿主作用域，并挂上 agent/created。其它路径是空操作。 */
  bind(): void
  /** B 路径：设置某个 agent 此刻能看见的工具名。其它路径是空操作。 */
  sync(agent: unknown, names: readonly string[]): void
}
/**
 * 选一条路径并造出 sink。
 * @param ctx - 宿主上下文（至少 ctx.tools）。
 * @param hostWhen - hostSupportsWhen(ctx.tools) 的结果（A 路径判据）。
 * @param namesFor - 调用方注入的「某深度下该 agent 能看见的名字」（toolSink 不反向依赖 index.ts）。
 * @returns 三路 sink；mode 供 doctor 与状态行使用。
 */
export function createToolSink(
  ctx: SinkCtx,
  hostWhen: boolean,
  namesFor: (depth: number) => readonly string[],
  loadRegistry: RegistryLoader = loadPipelineRegistry,
): ToolSink {
  const tools = ctx.tools
  if (hostWhen) {
    return {
      mode: 'when',
      register: (tool, when) => callRegister(tools, tool, when ? { when } : undefined),
      bind: () => undefined,
      sync: () => undefined,
    }
  }
  const registry = loadRegistry(ctx)
  if (registry === undefined) {
    return {
      mode: 'legacy',
      register: tool => callRegister(tools, tool, undefined),
      bind: () => undefined,
      sync: () => undefined,
    }
  }
  /** 已被注册表拒绝的 agent：保持全量可见（fail-open），不再重复 warn。 */
  const full = new WeakSet<object>()
  const setOne = (agent: unknown, names: readonly string[]): void => {
    // 注册表用 WeakMap 以 agent 为键，非对象无从下手：直接跳过，绝不在事件里抛。
    if (agent === null || typeof agent !== 'object') return
    if (full.has(agent)) return
    try {
      registry.set(agent, names)
    } catch (error) {
      full.add(agent)
      ctx.logger?.warn?.(
        `dsh-browser-cdp: tool registry refused the tool set for one agent (${(error as Error).message}); ` +
          'that agent keeps every bcdp_* tool visible (fail-open).',
      )
    }
  }
  return {
    mode: 'registry',
    // 只进内部注册表：定义一旦直接交给宿主，每个 agent 都会继承它，set() 也就收不回来了。
    register: tool => registry.register(tool),
    bind: () => {
      const include = tools.include
      if (typeof include === 'function') {
        // 成员调用：宿主 close over `this`（见 types.ts 里 register 的同一条注释）。
        const dispose = (tools.include as (r: unknown) => () => void).call(tools, registry)
        ctx.effect?.(() => dispose)
      }
      const on = ctx.on
      if (typeof on === 'function') {
        const handler = (payload: { agent?: unknown }): void => {
          const agent = payload?.agent
          if (agent !== undefined) setOne(agent, namesFor(0))
        }
        const off = on.call(ctx, 'agent/created', handler as (p: unknown) => void)
        if (typeof off === 'function') ctx.effect?.(() => off)
      }
    },
    sync: (agent, names) => setOne(agent, names),
  }
}

/** Member call, never a detached reference: the host closes over `this`. */
function callRegister(tools: SinkTools, tool: unknown, options: unknown): () => void {
  return (tools.register as (t: unknown, o?: unknown) => () => void).call(tools, tool, options)
}

const PIPELINE_SPECIFIER = '@deepseek-ai/dsh-tools/pipeline'


/**
 * 惰性解析 @deepseek-ai/dsh-tools/pipeline 的 AgentToolRegistry（默认加载器）。
 *
 * 两条解析路径，都失败才算失败：
 *  1. createRequire(import.meta.url) —— 产物是 ESM chunk 时 import.meta.url 有效；
 *  2. 退回向宿主宿主包根解析 —— 产物被包成 CJS 包装时 import.meta.url 会缺席，
 *     此时按 @deepseek-ai/dsh-tools/package.json 的目录向上找 node_modules。
 * 解析/实例化失败一律 undefined（调用方退回 legacy 并 warn），绝不抛。
 */
function loadPipelineRegistry(ctx: SinkCtx): ScopedRegistry | undefined {
  try {
    const Ctor = resolveAgentToolRegistry()
    if (typeof Ctor !== 'function') return undefined
    return new Ctor()
  } catch (error) {
    ctx.logger?.warn?.(
      'dsh-browser-cdp: host offers ctx.tools.include() but ' + PIPELINE_SPECIFIER + ' is not ' +
        `resolvable (${(error as Error).message}); per-agent tool gating falls back to instance level.`,
    )
    return undefined
  }
}

/** 取 AgentToolRegistry 构造器：先按 import.meta.url，再按宿主包根。 */
function resolveAgentToolRegistry(): (new () => ScopedRegistry) | undefined {
  const attempts: (() => unknown)[] = [
    () => createRequire(import.meta.url)(PIPELINE_SPECIFIER),
    () => createRequire(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-tools/package.json'))(PIPELINE_SPECIFIER),
  ]
  let last: unknown
  for (const attempt of attempts) {
    try {
      const mod = attempt() as { AgentToolRegistry?: new () => ScopedRegistry } | undefined
      const Ctor = mod?.AgentToolRegistry
      if (typeof Ctor === 'function') return Ctor
    } catch (error) {
      last = error
    }
  }
  if (last !== undefined) throw last
  return undefined
}