# @bdd-source: src/tab-report.ts
# @bdd-anchor: TAB_REPORT_TYPE
# @bdd-anchor: MAX_REPORT_ELEMENTS
# @bdd-anchor: TAB_REPORT_TIMEOUT_MS
# @bdd-anchor: TAB_REPORT_FILE_PREFIX
# @bdd-anchor: REPORT_ENABLE_METHODS
# @bdd-anchor: DEGRADED_ENGINE
# @bdd-hash: 20e01d36598b

Feature: tab-report
  作为本仓维护者
  我需要 src/tab-report.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】tab-report 的导出面与锚点一致
    Given 源码文件 "src/tab-report.ts" 存在于当前工作树
    And 其导出面包含 `TAB_REPORT_TYPE`、`MAX_REPORT_ELEMENTS`、`TAB_REPORT_TIMEOUT_MS`、`TAB_REPORT_FILE_PREFIX`、`REPORT_ENABLE_METHODS`、`DEGRADED_ENGINE`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/tab-report.feature 的锚点与源码导出一一对应

  Scenario: 【现状】tab-report 的镜像与源码同 commit 维护
    Given 源码文件 "src/tab-report.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
