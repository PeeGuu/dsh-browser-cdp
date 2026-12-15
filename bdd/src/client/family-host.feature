# @bdd-source: src/client/family-host.ts
# @bdd-anchor: FamilyTabEntry
# @bdd-anchor: FamilyHostSlots
# @bdd-anchor: FAMILY_CLAIM_RANK
# @bdd-anchor: FAMILY_CLAIM_DELAY_MS
# @bdd-anchor: FamilyHostSectionProps
# @bdd-anchor: eqRows
# @bdd-hash: 8faf54368548

Feature: client/family-host
  作为本仓维护者
  我需要 src/client/family-host.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】client/family-host 的导出面与锚点一致
    Given 源码文件 "src/client/family-host.ts" 存在于当前工作树
    And 其导出面包含 `FamilyTabEntry`、`FamilyHostSlots`、`FAMILY_CLAIM_RANK`、`FAMILY_CLAIM_DELAY_MS`、`FamilyHostSectionProps`、`eqRows`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/client/family-host.feature 的锚点与源码导出一一对应

  Scenario: 【现状】client/family-host 的镜像与源码同 commit 维护
    Given 源码文件 "src/client/family-host.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
