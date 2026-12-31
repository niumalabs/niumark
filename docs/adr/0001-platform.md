# 0001 · 以项目记忆检索和撤权迁移 NiuMark

2026-12-31，首阶段记录。默认入口与回退方式已由 [ADR 0002](0002-workspace.md) 更新。产品维护团队 NiumaLabs，业务、安全、发布复核人待指定。采用 [niuma-template](https://github.com/niumalabs/niuma-template/tree/fff70af77a0b479153e78f54ebbfcad250e85c90) 的 NML-ENG 2.0，原基线 a8a64a1 加本地 1.0 工作树。标准正文 SHA-256 为 `cc9c809e7be9b5dc44db2c887482d70cf6a5708bb745a9af1111ada49ecb8516`。

## 任务 NM-ARCH-01

面向项目所有者与已授权宿主。检索已确认记忆，核对原文版本、范围和渠道，撤销指定授权后重读必须失败。先写共同的 OpenAPI，React 使用生成 SDK、TanStack Query、共享 Button、FilterBar 和主题。对照单机版本检查空态、拒绝、失败、重试、多项目切换和键盘操作。PostgreSQL 使用真实隔离库验证两租户、并发版本冲突、行级安全与撤权。仅处理合成样本，不调用真实模型。

- 保留本地 SQLCipher、菜单栏、项目令牌、MCP、Codex 和原有客户端。按标准第 14.2 节将 Vue 冻结到 web-legacy，新页面由 web 独立构建并经 /review/ 访问。回到 / 即可使用原界面。未启用线上流量统计，使用率未知。
- PostgreSQL 18 由独立入口使用。与本地版共用协议，不复制令牌，不双写。采用 SQLx 0.9.1，模板 0.8 的原生 SQLite 链接约束与现有 SQLCipher 冲突。无需降级加密库。只给 API 编译 PostgreSQL 依赖。先用 PostgreSQL 过滤，Redis、Milvus 待性能或召回证据再评审。
- 不开放公网、全局 Hook、自动升级和自动发布。工作区受限凭据用于回环联调，企业 OIDC、受控模型出口和生产恢复专项未验收。旧客户端仍需兼容原有工作流。
- 迁移期间按路由切换。项目维护团队于 2027-03-31 复核使用情况、旧版完整回归和剩余页面差距。目标退出日为 2027-06-30，须覆盖至少两个发布周期且无存量调用后再批准删除。检测到权限串读、旧版本泄漏或恢复失败时立即停止新入口，保留新增数据并执行[回退](../operations.md)。
