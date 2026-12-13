# Moli 后端（受管无头引擎，可选通道）

> 第六类连接通道。与 CDP 端点 / 本机 ego CLI / Tabbit CLI / Lightpanda / obscura
> 并列，在设置面板里是一条**本机单例**连接行。
> 口径：本文每一行都对齐 `capabilitiesFor('moli')` 与 P0 实测（`.agents/plans/bcdp-headless-shell-moli/findings.md` §2.1/§4）。

## 它是什么

[Moli](https://github.com/lexmount/moli) 是一个 Rust + rusty_v8 的无头浏览器 /
自动化服务器（本机实测 1.1.31，Windows x86_64）。它的 CDP 面**可用度接近 Chrome**：
`Runtime.evaluate`、`Input.*`、`DOM.*`、`Page.captureScreenshot`、`Page.startScreencast`、
`Page.downloadWillBegin` 都真实工作——但 `/json/version` 里它的 `Browser` 字段是
`Chrome/156.0.8078.74`，只多一个 `Moli-Version` 侧字段，所以**引擎识别只能来自连接行的 kind，
不能来自 `/json/version`**。

- **二进制只探测、不代下载**：Moli 官方安装是 `curl … | sh`。插件只按顺序探测
  显式 `servePath` → PATH → `%LOCALAPPDATA%\Programs\moli\moli.exe` →
  `C:/Program Files/moli/moli.exe` → `~/.dsh/cache/dsh-browser-cdp/bin/moli.exe`
  （unix：`/usr/local/bin` → `/opt/homebrew/bin` → `~/.local/bin` → 缓存目录），
  探测不到就是 `binary-not-found` 结构化错误。**不替你跑安装脚本**——那是供应链决定，不是插件的。
- **托管生命周期**：插件拉起 `moli serve`、复用同一个实例、停用时 kill-tree。
  与受管 Chrome / Lightpanda / obscura **互斥**（同一台机器只有一个受管实例槽位）。
- **单例**：一台机器一条 Moli 连接行；第二次添加被拒绝（`moli-already-exists`）。

## 为什么它能走「注入端点」而 obscura 不能（关键设计）

P0 实测（Q1）把路线定成了 **A**：**同一个 serve 进程内所有 ws 共享同一个浏览器上下文**。

| 实验 | 结果 |
|---|---|
| ws A 建页、导航、写 cookie | A 里读到值 |
| ws B 连同一个 serve | B 读到 A 写的 cookie、attach 同一 target、看到同一文档状态 |
| 重启 serve（同 `--profile-dir`） | cookie 仍在（profile 落盘）|
| 不传 `--profile-dir` | 落到 `%TEMP%`，本机 ACL 下 `os error 5` 直接起不来 |

所以 Moli 走的是和 Lightpanda **同构**的路径：`injectsEndpoint: true` +
`channel.egoRuntime: true`，每次 `bcdp_*` 调用注入同一个受管 wsUrl，页面在调用之间保持温暖。
**不要**把 obscura 的 `exec` 常驻单连方案搬过来——那是 per-websocket 语义才需要的。

## layout：能力开关，不是性能档（最容易踩的坑）

`moli serve` 默认是 `--mock`：**有确定性兼容几何，但没有布局/不渲染**。此时截图、
实时画面、坐标点击**不是变慢，而是直接报错**：

```
-32000  renderer layout is disabled; start Moli with --lazy or --realtime
```

| `moliLayout` | 追加 flag | 截图 / 实时画面 / 坐标点击 | 建议 |
|---|---|---|---|
| `mock`（默认） | 无 | ❌ `-32000` | 纯文本/DOM 任务 |
| `lazy` | `--lazy` | ✅ 按需布局 | **要像素能力就选它** |
| `realtime` | `--realtime` | ✅ 布局常开（实验性） | 连续动画/频繁坐标操作 |

- 插件把这个错误码映射成 `BACKEND_UNSUPPORTED`（`retry: never`），hint 直接告诉你
  「把 moliLayout 改成 lazy/realtime 重开本行」——**不要换后端重试**。
- layout 属于连接行的身份：改了 layout 后 probe 会停掉旧 serve 再拉新的（`launchMoliServe`
  的复用条件是 layout 相等）。静默复用 mock serve 会让「我明明开了 lazy」变成谜案。
- **Moli 是第一个能开观察窗的轻量引擎**（前提 layout ≠ mock）。

## 能力与限制（逐格有实测出处）

| 项 | 状态 | 出处 |
|---|---|---|
| `screencast`（观察窗实时画面） | ✅ 仅 layout ≠ mock | Q3：`--lazy`/`--realtime` 下 `startScreencast` 出帧；mock 下 `-32000` |
| `overlay`（面板点选） | ✅ | Q4：`DOM.enable` 后 `Overlay.enable` 成功 |
| `bindingCalled` | ✅ | Q4：`Runtime.addBinding` 被接受 |
| `imageFormat` | `jpeg` | Q3：png/jpeg 都可用，jpeg 体积更小且是 CDP 默认 |
| `loadEvent` | ✅ | Q5：`readyState=complete`、导航完成事件正常 |
| `downloadEvents`（`bcdp_download` 等事件） | ✅ | Q4：`Page.downloadWillBegin` + `downloadProgress` 且文件落盘 |
| `browserClose` | ❌ | 受管语义：`killTree` 是停止路径（与 obscura 相同） |
| 原生对话框 | 引擎自身不支持 | 触发即结构化报错，不回退 |
| 观察窗登录引导 / 人工过验证码 | ❌（无窗口） | 无头引擎都不能人工兜底 |

## 「不支持就显式报错，绝不回退」

Moli 通道上不可用的能力**返回结构化错误**（`BACKEND_UNSUPPORTED` / `engine-unsupported`），
不会静默改走 ego / 受管 Chrome。这是刻意设计：一个悄悄换后端的工具，会让「为什么我的
cookie 不见了 / 为什么截图是另一个浏览器」变成无法调试的谜。

迁移指引：需要该能力 → 换一个有头通道（CDP / 受管 Chrome / ego CLI）或把 layout 调对，
而不是重试同一个调用。参见 `references/recovery.md`。

## 二进制与配置

| 设置 | 作用 |
|---|---|
| 连接行 `servePath` | 显式二进制路径；留空 = 自动探测（见上） |
| 连接行 `storageDir` | `--profile-dir`：cookie/IndexedDB 落盘目录；留空 = `<stateDir>/moli-profile` |
| 连接行 `layout` | `mock` / `lazy` / `realtime`（见上表） |
| `moliArgs` | 追加到 `moli serve` 的额外参数（**托管参数会被过滤掉**：`--host`/`--port`/`-p`/`-P`/`--profile-dir`/`--cookie-jar`/`--screencast-interval-ms`/`--mock`/`--lazy`/`--realtime`/`--scrollbars`） |

托管 argv：`moli serve --host 127.0.0.1 --port <分配> --profile-dir <受管目录>` +
（`lazy`/`realtime` 时追加对应 flag）+ 过滤后的 `moliArgs`。

## 排查

`bcdp_doctor` 会打印一段 `moli` 身份行：解析到的二进制与其版本（`moli --version`）、
受管 serve 的 `pid` / `alive` / `port` / `profile` / `layout` / `endpoint`。
加行后先看这段，再谈别处。
