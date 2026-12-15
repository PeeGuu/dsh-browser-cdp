# @bdd-source: src/support/cross-layer.ts
# @bdd-anchor: CROSS_LAYER_CONFLICT
# @bdd-anchor: DEFAULT_CONFLICT_WINDOW_MS
# @bdd-anchor: CROSS_LAYER_WRITES
# @bdd-anchor: CrossLayerVerdict
# @bdd-anchor: crossLayerVerdict
# @bdd-anchor: readPeerActivity
# @bdd-hash: 6b62f6a1469d

Feature: support/cross-layer
  作为本仓维护者
  我需要 src/support/cross-layer.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】support/cross-layer 的导出面与锚点一致
    Given 源码文件 "src/support/cross-layer.ts" 存在于当前工作树
    And 其导出面包含 `CROSS_LAYER_CONFLICT`、`DEFAULT_CONFLICT_WINDOW_MS`、`CROSS_LAYER_WRITES`、`CrossLayerVerdict`、`crossLayerVerdict`、`readPeerActivity`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/support/cross-layer.feature 的锚点与源码导出一一对应

  Scenario: 【现状】support/cross-layer 的镜像与源码同 commit 维护
    Given 源码文件 "src/support/cross-layer.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
