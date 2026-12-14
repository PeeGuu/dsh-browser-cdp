# @bdd-source: src/cdp/cli-link.ts
# @bdd-anchor: CliOrigin
# @bdd-anchor: SpawnShape
# @bdd-anchor: MACOS_APP_BUNDLE_CLI
# @bdd-anchor: CLI_READY_SENTINEL
# @bdd-anchor: CLI_STATUS_TIMEOUT_MS
# @bdd-anchor: CliRunRequest
# @bdd-hash: 72f1bd6359ee

Feature: cdp/cli-link
  作为本仓维护者
  我需要 src/cdp/cli-link.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】cdp/cli-link 的导出面与锚点一致
    Given 源码文件 "src/cdp/cli-link.ts" 存在于当前工作树
    And 其导出面包含 `CliOrigin`、`SpawnShape`、`MACOS_APP_BUNDLE_CLI`、`CLI_READY_SENTINEL`、`CLI_STATUS_TIMEOUT_MS`、`CliRunRequest`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/cdp/cli-link.feature 的锚点与源码导出一一对应

  Scenario: 【现状】cdp/cli-link 的镜像与源码同 commit 维护
    Given 源码文件 "src/cdp/cli-link.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
