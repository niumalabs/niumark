# 组件索引 · @niumalabs/ui

仓库中可直接运行的实现位于 web/packages/ui。0.1.0 源自 [模板基线](adr/0001-platform.md)，由本仓库工作区消费。尚未向注册表发布，本地增量由 NiumaLabs 知微团队维护。组件包统一从公开入口导出，主题在应用根部只导入一次。

| 关键词 | 公开入口和行为 | 限制 | 消费方 / 证据 |
|---|---|---|---|
| Button，按钮、图标、操作 | @niumalabs/ui，variant、size、asChild 及原生属性 | 图标按钮提供可访问名。表单内显式指定 type | 工作区、记忆详情、授权、FilterBar / e2e |
| FilterBar，单选、筛选条、切换 | @niumalabs/ui，label、choices、value、onChange | 受控选择，通过 aria-pressed 暴露状态。适合少数短选项。无请求、权限、业务枚举 | 记忆类型、授权有效性筛选 / e2e |
| theme.css，主题、颜色、圆角 | @niumalabs/ui/theme.css，CSS 变量和 .dark | 根节点切换。业务使用语义类 | 审阅页、按钮 / 窄屏深色模式测试 |
| Input、Textarea、NativeSelect | @niumalabs/ui，原生受控表单属性 | 使用 label 或可访问名，错误由业务呈现 | 搜索、编辑、项目切换 / e2e |
| Dialog | @niumalabs/ui，标题、正文、确认回调、忙状态与危险样式 | 原生模态焦点，Esc 取消，提交时禁止重复确认。授权由后端校验 | 编辑、遗忘、撤权 / e2e |
| Library、Grants | web/src/features/library 和 grants 的公开入口 | 接收生成客户端与项目 ID，不能跨功能访问 | [应用层](../web/src/app/App.tsx) / [端到端测试](../web/e2e/review.spec.mjs) |
| Editor、Forget | web/src/shared/Editor.tsx | 复用版本、层级、可见性和有效期表单 | 记忆审阅与任务接续 |
| Panel、ErrorText、useSettings、useGrants、useSave | web/src/shared/Workspace.tsx | 项目查询、写入失效和状态反馈，按项目隔离 | 任务接续、授权、项目接入、备份恢复 |
| Task、Settings、Audit、Backup | web/src/features 下的 task、connections、backup | 工作台组合，原生能力由宿主提供 | [工作台验收](../web/e2e/workspace.spec.mjs) |

## 调用示例

```tsx
import { FilterBar } from "@niumalabs/ui"
<FilterBar label="按授权状态筛选" choices={choices} value={filter} onChange={pick} />
```

新增场景先找同义词和已有调用方。若计划将状态筛选复用在同一页面，只新增一组 choices 和状态，避免创建 TaskStatusFilterBar 副本。

## 上游与更新

Button 来自 [shadcn/ui 组件源码](https://ui.shadcn.com/r/styles/new-york-v4/button.json)，2026-12-31 取样。本地将 cn 改为内部工具，Slot 改为单包导入。保留 web/packages/ui/LICENSE-shadcn.txt。生成的 SDK 由锁定的 Hey API 工具产生，许可保存在 web/LICENSE-hey-api.txt。不得自动拉取最新代码覆盖本地改动。上游同步时对照差异，复核许可与依赖并跑所有消费者测试。

本次保留原有 Button 和 FilterBar 的公开接口。新增导出可独立移除，回退时先恢复上个消费端版本。共享组件内禁止请求、授权判断及产品枚举。新增样式使用主题变量。
