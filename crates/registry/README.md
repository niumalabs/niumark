# PostgreSQL 记忆与授权

本模块为独立开发入口提供事务边界。`apps/api` 负责回环 HTTP、请求体限制和问题响应，`crates/registry` 负责认证、授权、记忆、版本和审计。`crates/context` 复用日期词识别与任务主题提取，避免 PostgreSQL 服务依赖 macOS、SQLCipher 或桌面 UI。

## 凭据与所有权

在专用库按顺序执行[基线](../../migrations/0001_registry.sql)和[工作台迁移](../../migrations/0002_workspace.sql)。项目由 `tenant_id`、`id` 和 `owner_id` 定位。身份侧为每次会话生成独立随机密钥（至少 32 字节的安全随机数），以租户 UUID、点号和无填充 base64url 密钥组成凭据，表中仅存整串 SHA-256 的原始 32 字节摘要。`credentials` 还需唯一 UUID、所有者、签发及过期时间。凭据前缀仅用于选择分区，完整摘要、归属、有效期和项目绑定共同决定访问权限。使用事务局部租户上下文，提交或回滚后自动失效。

管理会话的 project_id、agent、model、channel、trust 都为空。只读渠道必须同时填写这五项，且项目属于该用户。每条授权的项目、渠道、Agent 和模型固定不变。变更时撤销旧授权并重新签发。外部渠道只能读取外部可见且未过期的正文。撤销与读取在凭据行上互斥，审计失败不返回结果。管理员会话不能冒充模型渠道。

## 接口与边界

[OpenAPI](../../contracts/openapi.json) 收录 41 个操作，除本机 codex.enable 和 codex.ask 外均由独立服务提供。检索每页默认 20、最多 100，`after` 携带上一页末项 ID。`memory.bootstrap` 按解析后的主题检索，限制条数和正文字符数。模型切换应由受控宿主使用新的绑定重新调用。服务不自行调用模型。`memory.create` 以 operationId 作为新记录标识，原样重试返回未变的初版。同键变参、记录已变化或已遗忘均返回 409。更新和遗忘校验旧版本。审计只保留操作、凭据和资源引用，不保留正文副本。

`workspace` 处理项目、路径、授权、审计和提炼开关。`memory` 在排序前完成授权过滤并绑定共享版本。`edit` 处理候选、版本、交接、冲突和合并。`transfer` 处理 Markdown、JSON 与口令备份。独立服务依赖关闭 local 特性的 niumark-core。PostgreSQL 的手动快照需独立口令，每项目保留最近 14 份。基础设施备份和生产恢复必须另行落实。

外部调用方只走授权接口。只读路径只能检索、获取和引导。贡献路径还可提交候选与交接。来源绑定的产品只能按适配器能力提交或读取，授权必须同时匹配 origin。切换路径前清除下游会话历史。见 [运行手册](../../docs/operations.md)。
