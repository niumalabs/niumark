# 牛马知微 · NiuMark

**见微知著 · 长期记忆与知识复用**

牛马知微在本机保存个人偏好、项目决策、工作经验和限时交接。项目和渠道由用户授权。每次从知微发起 Codex 请求都会重新读取记忆，读取失败即停止。项目之间默认隔离。

[安装及验收](docs/1.1验收指南.md) · [本次测试记录](docs/架构升级验证.md) · [系统架构](docs/架构与扩展.md) · [接口与 MCP](docs/接入说明.md) · [产品名录](牛马系列产品名录.md)

## 1.1.0 本机验证版

牛马系列新项目统一使用 [niuma-template](https://github.com/niumalabs/niuma-template)，执行 [NML-ENG 2.0](standards/niuma/STANDARD.md)。知微桌面与独立服务使用同一套 React 工作台和版本化接口。旧版 Vue 源码只用于兼容回归。

从「记忆审阅」管理五层记忆、交接、候选、版本和共享。「任务接续」按绑定模型读取和预览，内置 Codex 仅在本人确认后调用。「渠道授权」「项目接入」「访问审计」「备份恢复」管理渠道、产品来源、目录和数据迁移。

[协作规则](AGENTS.md) · [架构决策](docs/adr/0002-workspace.md) · [组件索引](docs/components.md) · [OpenAPI](contracts/openapi.json) · [运行与回退](docs/operations.md) · [升级验证](docs/架构升级验证.md)

![新版记忆审阅](docs/screenshots/review.png)

## 在 Mac 使用

支持 Apple Silicon 和 macOS 14 及以上。解压 `NiuMark-1.1.0-macOS-arm64.zip`，双击「安装或升级.command」。应用安装在 `~/Applications`，启动后从菜单栏「知微」打开。关窗释放 WebView，后台进程继续响应本机接口。使用菜单退出应用。这个本机验证包采用临时签名，未做 Apple 公证。

首次运行可以将旧版 0.1 工作区复制到加密库。请先退出旧版，妥善保存原文件和已有导出。数据目录为 `~/Library/Application Support/NiuMark`，密钥保存在本机钥匙串。整库迁移保留原授权，文件恢复只创建独立的新项目。

1. 建立两个虚构客户项目。在甲项目新增「客户汇报方案」，保存结论和下一步。只对可以发给外部模型的条目勾选外部可读。
2. 打开「任务接续」，分别为需要的模型授权。输入「继续昨天的客户汇报方案」，选「读取授权记忆」。核对正文、命中原因及排除数量后再发送。
3. 将回复保存为交接，切换模型重新预览。换到乙项目或撤销授权，核对这份交接不再出现。详见 [Codex 接入与实测](docs/Codex接入与实测.md)。

内置 Codex 入口需要本机已经登录并有相应模型权限。普通 Codex 项目可单独配置钩子，需要本人审阅并信任。未启用 Claude。第三方宿主需要按 [接入契约](docs/接入说明.md) 主动读取，无法强制所有程序的模型请求都经过知微。

## 技术选择

| 模块 | 采用方案 |
|---|---|
| 新界面 | React 19、TypeScript strict、Vite、Tailwind CSS 4、shadcn/ui 和 @niumalabs/ui。使用生成的 OpenAPI 客户端与 TanStack Query |
| 新服务 | Rust 2024、Tokio、Axum、SQLx、PostgreSQL 18。独立迁移、租户行级策略、项目授权和版本校验 |
| 本地兼容 | Rust 菜单栏、Wry、SQLCipher、备份、Codex、MCP 及项目钩子。原 Vue 3 工作台单独构建，仅维护兼容性 |
| 选配 | 需要缓存时评估 Redis，需要向量库时评估 Milvus。当前没有这两项运行依赖 |

独立服务仅在回环地址开发验证，不复制桌面数据或凭据。两端共享记忆校验、检索、候选、产品适配和归档格式。独立服务支持版本、限时交接、跨项目共享和加密恢复，模型调用由受信宿主执行。详见 [PostgreSQL 边界](crates/registry/README.md)。

## 从源码构建

使用 Rust 1.101.0、macOS 命令行工具、Node.js 24.24.0、npm 和 Python 3.11 以上。首次安装需要访问依赖源。已构建的安装包无需开发环境。

```sh
npm run setup
npm run build
npm run demo
```

演示服务默认在本机 47832 端口运行，打开终端中的私密管理链接。演示库全部使用合成数据，关闭后清空。管理链接有效 12 小时，禁止转发给模型。

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动本机加密工作区，默认端口 47831。首次从旧版升级推荐使用桌面版 |
| `npm run desktop` | 构建、临时签名并核验应用，在 release 生成包与校验文件 |
| `npm test` | 打包前端、类型检查、Rust 测试及独立进程回归，不调用线上模型 |
| `python3 -I -B tools/verify.py --postgres` | 组织规则、契约、Rust、两端构建、浏览器和一次性 PostgreSQL 18 专项，需 Docker 和 Chromium |
| `npm run example` | 用已编译的 Rust 服务模拟交接 |
| `npm run test:legacy` | 隔离构建旧版，执行 Chromium 页面操作，使用隔离目录，需另备 Chrome，Playwright 由 web 锁文件提供 |
| `node test/performance.mjs` | 200 条合成记忆的服务进程 RSS 和本机端口请求耗时 |
| `node test/live-codex.mjs` | **实际调用模型**。四个独立会话使用合成数据，会消耗模型额度 |

浏览器测试可用 `NIUMARK_PLAYWRIGHT` 指定 playwright-core 的绝对路径，`NIUMARK_CHROME` 指定浏览器可执行文件。`NIUMARK_TEST_BIN` 可以指向解压后应用内的可执行文件。验收前请先构建应用。

## 数据边界

- 本地单人使用。不同工作区名称支持逻辑隔离。同一系统账户下能够直接运行本地程序、读取密钥或控制进程的人属于可信操作员。
- 记录默认内部可见。个人和系列记忆可逐项目共享当前版本。修改、删除、过期或撤销会使原共享失效。候选需要本人确认。
- 自动提炼在本机按规则执行，按项目开启。语义检索使用概念词表与可用的系统向量，关联结果按可见记录动态计算。
- 通用接入由宿主固定真实端点并负责清空前一轮上下文。撤权不能收回已发送的资料。备份和导出不随原文删除而清除。JSON 和 Markdown 文件没有加密。
- [研发需求](docs/NiuMark_研发需求说明.md) · [17 项切换场景](docs/NiuMark_切换验收样例.json) · [界面设计](docs/界面设计.md)
