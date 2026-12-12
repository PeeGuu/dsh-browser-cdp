import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * 宿主版本区间：**开区间**（>=0.1.0-rc.2，无上界）。
 *
 * 为什么不再写上界：上界 `<0.3.0-0` 会让 0.3.0-alpha.1 的 host-farm 直接判
 * "is incompatible with dsh"，而 0.3 的注册面（register(tool) + include）在本
 * 仓已按三路分派适配（见 tests/tool-gate-registry.test.ts）。开区间的代价明写
 * 在 CHANGELOG：0.3 的 client 半边未实测，所以 0.3 行标记为 experimental。
 *
 * 这个文件自带 semver 比较（不引依赖）：它要断言的是**区间语义**本身，
 * 而不是某个库的实现。
 */

const RANGE = (JSON.parse(
  readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
) as { engines: { dsh: string }; dsh: { engines: { dsh: string }; compatibility: { dshReleases: Record<string, string> } } });

/** 解析成可比的三段数字 + 预发布标识。 */
function parse(v: string): { nums: number[]; pre: string[] } {
  const [core, pre = ""] = v.split("-", 2);
  const nums = core.split(".").map(Number);
  return { nums: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0], pre: pre === "" ? [] : pre.split(".") };
}

/** semver 预发布先后：数字段 < 字母段；无预发布 > 有预发布。 */
function cmp(a: string, b: string): number {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  if (x.pre.length === 0 && y.pre.length === 0) return 0;
  if (x.pre.length === 0) return 1;
  if (y.pre.length === 0) return -1;
  const n = Math.max(x.pre.length, y.pre.length);
  for (let i = 0; i < n; i += 1) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn) return -1;
    if (qn) return 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/** 只支持本仓实际使用的那一种区间：">=x.y.z"（可选预发布）。 */
function admits(range: string, version: string): boolean {
  const m = /^>=(\S+)$/.exec(range.trim());
  if (m === null) throw new Error(`unsupported range: ${range}`);
  return cmp(version, m[1]!) >= 0;
}

describe("engines.dsh 是开区间", () => {
  it("package.json 两处 engines 一致且只留下界", () => {
    expect(RANGE.engines.dsh).toBe(">=0.1.0-rc.2");
    expect(RANGE.dsh.engines.dsh).toBe(RANGE.engines.dsh);
  });

  it("真实语义：rc.1 拒、rc.2/0.2.x/0.3.x 全部放行", () => {
    const r = RANGE.engines.dsh;
    expect(admits(r, "0.1.0-rc.1")).toBe(false);
    expect(admits(r, "0.1.0-rc.2")).toBe(true);
    expect(admits(r, "0.2.3-alpha.3")).toBe(true);
    expect(admits(r, "0.3.0-alpha.1")).toBe(true);
    expect(admits(r, "0.3.0")).toBe(true);
    // 开区间的代价：0.4 也会被放行，直到实测后再收（见 CHANGELOG）。
    expect(admits(r, "0.4.0-alpha.1")).toBe(true);
  });

  it("dshReleases 显式登记 0.3 的两条（experimental）", () => {
    const rel = RANGE.dsh.compatibility.dshReleases;
    expect(rel["0.3.0-alpha.1"]).toBe("experimental");
    expect(rel["0.3.0-rc.1"]).toBe("experimental");
    // 已实测的 0.2 线仍是 compatible。
    expect(rel["0.2.1-rc.5 || 0.2.2-rc.1"]).toBe("compatible");
  });
});
