# @bdd-source: src/worker/human-check.ts
# @bdd-anchor: HUMAN_CHECK_KINDS
# @bdd-anchor: HumanCheckKind
# @bdd-anchor: CHALLENGE_IFRAME_HOSTS
# @bdd-anchor: CHALLENGE_SELECTORS
# @bdd-anchor: CHALLENGE_TEXT
# @bdd-anchor: PageSnapshot
# @bdd-hash: f8f1e5042020

Feature: worker/human-check
  作为本仓维护者
  我需要 src/worker/human-check.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】worker/human-check 的导出面与锚点一致
    Given 源码文件 "src/worker/human-check.ts" 存在于当前工作树
    And 其导出面包含 `HUMAN_CHECK_KINDS`、`HumanCheckKind`、`CHALLENGE_IFRAME_HOSTS`、`CHALLENGE_SELECTORS`、`CHALLENGE_TEXT`、`PageSnapshot`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/worker/human-check.feature 的锚点与源码导出一一对应

  Scenario: 【现状】worker/human-check 的镜像与源码同 commit 维护
    Given 源码文件 "src/worker/human-check.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
