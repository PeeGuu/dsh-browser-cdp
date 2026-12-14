# @bdd-source: src/jev/render.ts
# @bdd-anchor: RenderCallTuning
# @bdd-anchor: DEFAULT_RENDER_TUNING
# @bdd-anchor: RenderCallOptions
# @bdd-anchor: RenderCallResult
# @bdd-anchor: buildWorkerScript
# @bdd-anchor: parseWorkerReplies
# @bdd-hash: 9ed9a51ec515

Feature: jev/render
  作为本仓维护者
  我需要 src/jev/render.ts 的对外行为被规格化描述
  以便该文件的公开契约被改动时能先被门禁拦下

  Scenario: 【现状】jev/render 的导出面与锚点一致
    Given 源码文件 "src/jev/render.ts" 存在于当前工作树
    And 其导出面包含 `RenderCallTuning`、`DEFAULT_RENDER_TUNING`、`RenderCallOptions`、`RenderCallResult`、`buildWorkerScript`、`parseWorkerReplies`
    When 运行本仓门禁测试（含 bdd-anchors 核对）
    Then 镜像 bdd/src/jev/render.feature 的锚点与源码导出一一对应

  Scenario: 【现状】jev/render 的镜像与源码同 commit 维护
    Given 源码文件 "src/jev/render.ts" 的内容指纹记录在镜像头部
    When 源码被修改而镜像未随之重生成
    Then `npm run bdd:check` 列出该镜像漂移并退码 1
