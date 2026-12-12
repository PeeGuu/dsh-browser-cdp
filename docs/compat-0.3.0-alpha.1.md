# 0.3.0-alpha.1 实测证据（Stage 2）

日期：2026-12-13　　宿主：`dsh 0.3.0-alpha.1`（host-farm cell `_host-farm/cells/0.3.0-alpha.1`，端口 3101）

## 1. 安装与冒烟

- 反证：已发布版 `dsh-browser-cdp@1.29.1` / `dsh-union-search@0.41.4` 在 0.3 上被 peer 闸拒入：
  `dsh: installation rejected: Plugin dsh-browser-cdp@1.29.1 is incompatible with dsh 0.3.0-alpha.1: requirements {"engines...`
  （日志：`cells/0.3.0-alpha.1/plugin-add-dsh-browser-cdp@1.29.1.log`）
- 本分支打出的 tgz：`added 0.3.0-alpha.1 ← dsh-browser-cdp-1.29.1-compat.1.tgz`，无 incompatible。
- smoke：`smoke 0.3.0-alpha.1（:3101）… OK http://127.0.0.1:3101/?token=…（HTTP 303）`。
- 启动日志不再出现 `host does not support tools.register(def,{when})`。

## 2. 工具面取证（会话 JSONL）

解 `sandbox/home/sessions/**/session.v4.jsonl.zstd`（多帧 zstd，按 magic `28 b5 2f fd` 逐帧解）后取 `request/header.tools`：

| session | header 工具数 | `bcdp_*` | `union_*` |
| --- | --- | --- | --- |
| 07bda30f | 30 | 1（`bcdp_help`） | 0 |
| 25a80553 | 31 | 1（`bcdp_help`） | 0 |
| 48abd7a5 | 31 | 1（`bcdp_help`） | 0 |
| 4c9db7c6 | 31 | 1（`bcdp_help`） | 0 |

结论：注册面走的是逐 agent 收窄（`mode=registry`），不是「38 个工具常驻」。

## 3. 实测发现并修掉的两处

见 `CHANGELOG.md` 同节，要点：

1. `ctx.agents` 未 `inject` 时**读属性就抛**（cordis `cannot get property "agents" without inject`），
   `?.` 无效 → 改 `agentsOf()` try/catch。JSONL 原文：`tool/result` = `Error: cannot get property "agents" without inject`。
2. B 路径必须同时要求宿主有 `include`，否则工具会注册进一张接不进作用域的注册表（装上但零工具）。

## 4. 未覆盖

- 0.3 的 **client 半边**（watch 面板 / 侧栏 tab / 设置分节）本轮未取到渲染证据：
  farm probe 能驱动页面，但 0.3 设置页改版后「设置」入口 NOT_FOUND。按计划「渲染/未渲染都算通过」记录。
