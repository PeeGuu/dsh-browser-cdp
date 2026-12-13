# phi-cli 储备说明（不落码）

> 状态：**仅留档**。本插件不建 `kind: 'phi-cli'`，也不新建 `phi-cli-link.ts`。
> 本文只回答一个问题：什么条件下才值得重新评估。

## 为什么不建

2026-12 的调研（`.agents/plans/bcdp-headless-shell-moli/findings.md` §2.3）：

| 维度 | 结论 |
|---|---|
| Windows 可用性 | `os: darwin` 写死，`phibrowser-win` 没有 CLI 产物 → **Windows 零可用**，本计划无法验收 |
| 工具面 | 35 个 `bcdp_*` 里约 **16 个（~45%）** 能映射；输出无哨兵协议，需自写 `parsePhiOutput()` |
| 会话可续 | Space TTL ~30 min，回收后 `@N` refs 全丢 —— 与「会话可续」的承诺直接冲突 |
| 前置依赖 | 三个都卡在 Phi 上游：Windows CLI 产物、peer 白名单可配、`--json` schema 锁定；bcdp 侧无法独立推进 |

把一条「只有 macOS、只支持不到一半工具、会话还会自己过期」的通道做进产品，代价是每个
工具都要多一条 `kind` 分支与一份封口表，而用户拿到的是一半能力——这正是 `toolKinds.ts`
头注释要区分的两层归因被搅浑的地方。

## 未来重评估触发条件（任一满足再看）

1. Phi 发布 **Windows CLI 产物**（`phibrowser-win` 有可执行文件且 `--help` 稳定）；
2. 上游 `--json` 输出有**版本化契约**（能对着 schema 写解析器，而不是靠字符串嗅探）；
3. 有**非 macOS 用户**在 issue 里提出真实需求（不是「顺手支持一下」）。

三条同时不满足时，此页就是结论，不需要再开会。
