/**
 * src/runtime/moli-runtime.ts — the managed `moli serve` (route A).
 *
 * Route A was decided by measurement, not preference (findings §2.1): Moli
 * scopes browser state PER SERVE PROCESS, not per websocket — a second ws
 * attached to the same serve reads the cookies the first one wrote, attaches
 * the same target and sees the same document. That is exactly the Lightpanda
 * shape, so Moli rides the shared ego-runtime tool path (`channel.egoRuntime`)
 * and the probed wsUrl is INJECTED (`injectsEndpoint: true`): no per-call blank
 * browser, no bespoke executor to keep in sync with the tool table.
 *
 * The serve is still managed like obscura's: one singleton slot, readiness =
 * `/json/version` answers, profile dir mandatory (without `--profile-dir` Moli
 * stores in `%TEMP%`, which fails with `os error 5` on this machine).
 *
 * What Moli does NOT do is layout for free: `moliLayout: 'mock'` (the serve
 * default) answers screenshot / screencast / coordinate input with `-32000`,
 * which is why the capability projection in `cdp/capabilities.ts` keys the
 * pixel-facing flags off the layout instead of the engine name.
 */
import type { AttachState } from '../cdp-targets.ts'
import { probeEndpoint } from '../cdp-targets.ts'
import { launchMoliServe } from '../cdp/launcher.ts'
import type { BackendRuntime, ProbeContext } from './backend-runtime.ts'

async function probe({ input, cache, suggested, link, now }: ProbeContext): Promise<AttachState> {
  if (link.kind !== 'moli') {
    return cache.patch({ ...suggested, status: 'unreachable', code: 'runtime-kind-mismatch', message: 'moli runtime received a non-moli link', resolvedAt: now() })
  }
  const base: AttachState = {
    ...suggested,
    linkId: link.id,
    endpoint: '',
    wsUrl: '',
    linkKind: 'moli',
    ownsBrowser: true,
  }
  const launch = await launchMoliServe({
    servePath: link.servePath,
    storageDir: link.storageDir,
    layout: link.layout,
    extraArgs: input.moliArgs,
    timeoutMs: input.timeoutMs,
  }, input.launcherIo as never)
  if (!launch.ok) {
    return cache.patch({ ...base, status: 'unreachable', code: launch.code, message: launch.message, resolvedAt: now() })
  }
  const probeResult = await probeEndpoint(launch.endpoint, { timeoutMs: input.timeoutMs, now })
  return cache.patch({
    ...base,
    status: probeResult.ok && probeResult.wsUrl ? 'ready' : 'unreachable',
    endpoint: launch.endpoint,
    wsUrl: probeResult.wsUrl ?? '',
    engine: 'moli',
    code: probeResult.ok ? '' : probeResult.code,
    message: probeResult.ok
      ? (launch.reused ? 'moli serve reused' : 'moli serve launched')
      : ('moli serve is up but its endpoint did not answer: ' + probeResult.message),
    latencyMs: probeResult.latencyMs,
    resolvedAt: now(),
    endpointSource: launch.reused ? 'local' : 'local-launch',
  })
}

export const moliRuntime: BackendRuntime = {
  kind: 'moli',
  probe,
  // No executor: route A means the shared ego-runtime tool path does the work
  // (the whole point of the P0 measurement — see findings §2.1).
  localOnly: true,
  // Headless engine: it never touches the user's daily browser.
  ownsUserBrowser: false,
  // Frames come from the CDP screencast worker (the probed wsUrl is a real CDP endpoint).
  usesCdpWorker: true,
  // Route A — every tool run gets the managed serve's wsUrl. This is what turns
  // "one browser per call" into "one warm browser".
  injectsEndpoint: true,
  // Chrome-lineage CDP: Storage.getCookies / setCookies answer on the injected
  // wsUrl, so the full cookie bridge is available.
  supportsCookieBridge: true,
  channel: { frames: 'cdp-worker', tabbitInventory: false, egoRuntime: true, panelActions: false },
}
