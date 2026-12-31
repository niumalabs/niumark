# NiuMark 运行与恢复

## 两个运行入口

| 入口 | 工作区与凭据 | 数据与适用范围 |
|---|---|---|
| `niumark`，本机 47831，演示 47832 | 钥匙串、本地管理会话、独立渠道令牌 | 沿用 SQLCipher。`/` 与 `/review/` 都是 1.1 React 工作台 |
| `niumark-api`，本机 39181 | 独立的服务端凭据表，项目所有者临时会话或项目渠道凭据 | PostgreSQL 18 开发联调，管理页在 `/review/`。单实例，连接池最多 8 个连接 |

当前采用 enterprise 检查配置。对外发布、生产身份与高可用尚未验收。两入口只监听 127.0.0.1，使用同源 HTTP。不要将端口改为全网监听或代理本机管理接口。新服务不能访问本地钥匙串与桌面工作区。只读模型渠道无权创建长期记忆。桌面端仍可提交候选及保存交接。

## 开发和复验

[GitHub Actions 示例](ci/niuma-standard.yml.example)未启用。授权的仓库维护者可在评审后安装到 .github/workflows。当前直接运行 `python3 -I -B tools/verify.py --postgres`。该命令执行下列检查，附加 PostgreSQL 专项和双向加密备份互通。

在仓库根目录使用 Python 3.11 以上、Node 24.24.0 和 Rust 1.101.0。前端分别按自己的锁文件安装与构建。`web/dist` 为 React 独立部署目录。桌面组装只给本地副本添加会话标记，产物写入 web/dist-local。旧版工作台仅单独构建。全新检出需先构建前端，再编译会嵌入静态资源的 Rust 桌面入口。

```sh
npm run setup
npm run build
python3 -I -B standards/niuma/check.py repo
python3 -I -B tools/ai_rules.py
python3 -I -B -m unittest discover -s standards/niuma/tests
npm --prefix web run check:contract
npm run lint
npm --prefix web run test:unit
cargo fmt --all -- --check
cargo clippy --release --workspace --all-targets --locked -- -D warnings
cargo test --workspace --release --locked
cargo build --release --locked --workspace
node --test test/*.test.mjs
npm --prefix web run test:e2e
```

Playwright 使用 Chromium。可在 web 目录执行 `npx --no-install playwright install chromium --only-shell` 或通过 `CHROMIUM_PATH` 指定本机 Chrome。旧版页面复验用 `npm run test:legacy`，可通过 `NIUMARK_CHROME` 覆盖路径。不要把真实库或模型密钥交给测试。

### PostgreSQL 专项

```sh
NML_BROWSER_TEST=1 python3 -I -B tools/postgres_test.py
```

该命令使用 Docker 创建锁定摘要的 PostgreSQL 18 容器，随机口令、随机回环端口和临时文件系统，测试结束停掉并自动移除本次容器。只有显式指定 `NML_BROWSER_TEST=1` 才附带实浏览器和模拟模型接收端。独立专项自行构造管理员和最小权限运行角色，不使用现有数据库。常规 cargo test 中此项标为 ignored。验证脚本不得用于预发或生产。

### 独立开发服务

1. 用独立 PostgreSQL 18 空库和仅负责迁移的身份。管理员单独创建 `niumark_runtime NOLOGIN NOSUPERUSER NOCREATEROLE NOBYPASSRLS` 组，将专用受限登录角色加入此组。禁止给运行身份分配表所有权、创建角色或切换到高权限身份的权限。数据库仅向获准主机开放。
2. 迁移角色从仓库根目录显式执行 `psql -X -v ON_ERROR_STOP=1 -f migrations/0001_registry.sql` 后执行 `psql -X -v ON_ERROR_STOP=1 -f migrations/0002_workspace.sql`，通过受管连接配置指定目标。已有 0001 基线时仅执行第二项，先核对同一所有者的项目重名。参见[迁移决策](adr/0002-workspace.md)。运行时不执行建表，不自动迁移 SQLCipher。启动校验数据库主版本、RLS 与角色，校验失败即停止。
3. 临时管理凭据由可信身份侧预配，登录后创建项目和渠道凭据，具体字段见 [模块说明](../crates/registry/README.md)。当前仅允许合成数据联调。没有管理凭据就不能使用工作区。不要复制 `owner_` 或 `nm_` 本机令牌。生产 OIDC、委派和签发流程尚未完成。
4. 运行角色通过受管环境提供 `NIUMARK_DATABASE_URL`。从仓库根目录运行 `cargo run --release --locked -p niumark-api`。端口可由 `NIUMARK_API_PORT` 指定。使用服务自身的管理会话进入 `http://127.0.0.1:39181/review/`。测试本地版使用 `npm run demo`，两个进程互不转发请求。
5. 401 时重新认证。403 时检查真实绑定，同一任务不得自动换渠道绕过。409 时核实当前版本及操作记录。超时或 503 时先核对结果再决定重试。监测 API 延时、连接池、锁等待、拒绝率与审计写入失败，禁止记录正文、令牌和数据库连接串。

## 故障、回退和恢复

- 本机数据迁移前先退出应用，保存数据目录完整副本和可用的密钥恢复路径，另做加密项目导出并在隔离目录验证恢复。旧版安装包及升级前副本独立保留。退出后将整个目录复制到独立位置并校验文件摘要。运行新版二进制的 `verify-workspace-copy <备份目录>`，用原钥匙串项在临时目录重放日志并核验完整性、版本和快照。不要将密钥写入文件或日志。
- 桌面异常时保存当前数据，退出应用，启动安装器保留的上一版应用。1.1 仍兼容原库。仅在必要时将通过核验的离线副本还原到原路径，并检查期间产生的授权变动。独立服务异常时暂停其入口和模型外发，保全审计、变更后数据及加密备份，回退匹配的服务制品。不得删表、覆盖新记录或将请求自动切到另一个客户库。
- 企业上线前必须完成独立加密备份和时间点恢复。在无外联环境演练，复核项目、角色、版本、行级策略、删除与撤权，再由数据负责人批准恢复流量。RPO 15 分钟、RTO 60 分钟为目标，尚无实测结论。值班、独立复核人、备份保留期、密钥托管及告警渠道由 NiumaLabs 在投产前确认。
- G01–G10、AI01、NM-01 至 NM-17 及前端专项须按 [标准](../standards/niuma/STANDARD.md) 独立复核。监控、容量、恢复、真实模型出口和签名证据尚不完整，禁止把仓库检查当作发布验收。
