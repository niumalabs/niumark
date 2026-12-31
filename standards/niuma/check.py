#!/usr/bin/env python3
"""NML-ENG 2.0. Only reads declarations and supplied reports. Never executes project code."""
import argparse
import datetime as dt
import hashlib
import json
import math
from pathlib import Path
import re
import sys
import tomllib

BASE = Path("standards/niuma")
EDITION = "2.0"
GATES = [f"G{k:02d}" for k in range(1, 11)]
MEMORY = [f"NM-{k:02d}" for k in range(1, 18)]
METRICS = dict(readP95Ms=300, writeP95Ms=500, errorPercent=0.1,
               rpoMinutes=15, rtoMinutes=60)
FRONT = {"react", "react-dom", "typescript", "vite", "tailwindcss", "@niumalabs/ui"}
OTHER_UI = {"vue", "vue-router", "pinia", "element-plus", "antd", "@mui/material", "primevue"}
BACK = {"axum", "tokio", "sqlx", "serde", "tracing", "tower"}


class Invalid(ValueError):
    pass


def must(ok, message):
    if not ok:
        raise Invalid(message)


def obj(pairs):
    value = {}
    for k, v in pairs:
        must(k not in value, f"JSON 含重复键 {k}")
        value[k] = v
    return value


def read(path):
    data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=obj)
    must(isinstance(data, dict), f"{path} 顶层应是 JSON 对象")
    return data


def field(value, what):
    must(type(value) is str and value.strip() and value == value.strip()
         and not re.search(r"(?i)^(todo|tbd|replace|example|待填|请填写|<)", value),
         f"{what} 为空或仍是占位符")
    return value


def within(root, name, directory=False):
    name = field(name, "路径")
    rel = Path(name)
    must(not rel.is_absolute() and ".." not in rel.parts, f"必须是目录内相对路径 {name}")
    base = root.resolve(strict=True)
    path = base
    for part in rel.parts:
        path = path / part
        must(not path.is_symlink(), f"拒绝符号链接 {name}")
    must(path.resolve().is_relative_to(base), f"路径越界 {name}")
    must(path.is_dir() if directory else (path.is_file() and path.stat().st_size > 0),
         f"必需路径不存在或为空 {path}")
    return path


def sha(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def rust(folder):
    project = tomllib.loads(within(folder, "Cargo.toml").read_text(encoding="utf-8"))
    workspace = project.get("workspace", {})
    deps = set(workspace.get("dependencies", {})) | set(project.get("dependencies", {}))
    pkg = project.get("package", {})
    edition = pkg.get("edition", workspace.get("package", {}).get("edition"))
    if isinstance(edition, dict) and edition.get("workspace") is True:
        edition = workspace.get("package", {}).get("edition")
    must(edition == "2024", "在 package 或 workspace.package 中声明 Rust 2024")
    must(BACK <= deps, f"请在根清单统一声明 Rust 依赖 {sorted(BACK - deps)}")
    within(folder, "Cargo.lock")
    tool = tomllib.loads(within(folder, "rust-toolchain.toml").read_text(encoding="utf-8"))
    must(re.fullmatch(r"1\.\d+\.\d+", tool["toolchain"]["channel"]), "请锁定 Rust 补丁版本")


def web(folder):
    pkg = read(within(folder, "package.json"))
    deps = set(pkg.get("dependencies", {})) | set(pkg.get("devDependencies", {}))
    must(FRONT <= deps, f"Web 清单缺依赖 {sorted(FRONT - deps)}")
    must(not (OTHER_UI & deps), f"新前端禁止并行基础框架 {sorted(OTHER_UI & deps)}")
    if (folder / "packages/ui").exists():
        ui = read(within(folder, "packages/ui/package.json"))
        must(ui["name"] == "@niumalabs/ui", "本地 UI 包名称不一致")
        profile = read(within(folder, "packages/ui/components.json"))
        must(profile["tsx"] is True and profile["rsc"] is False, "shadcn/ui 必须配置 Vite TSX")
        within(folder, "packages/ui/src/index.ts")
        within(folder, "packages/ui/src/theme.css")
    scripts = {"check:contract", "lint", "typecheck", "test:unit", "build", "test:e2e"}
    missing = scripts - set(pkg.get("scripts", {}))
    must(not missing, f"Web 清单缺脚本 {sorted(missing)}")
    for key in scripts:
        field(pkg["scripts"][key], key)
    within(folder, "package-lock.json")
    ts = read(within(folder, "tsconfig.json"))
    must(ts["compilerOptions"].get("strict") is True, "根 tsconfig.json 须显式启用 strict")
    node = within(folder, ".node-version").read_text().strip()
    must(re.fullmatch(r"v?24\.\d+\.\d+", node), "请用 .node-version 锁定 Node 24 补丁版本")


def inspect_repo(root):
    rules = within(root, "AGENTS.md").read_text(encoding="utf-8")
    must("standards/niuma/STANDARD.md" in rules and "NML-ENG 2.0" in rules,
         "请在 AGENTS.md 合并组织规则和版本")
    standard = within(root, str(BASE / "STANDARD.md")).read_text(encoding="utf-8")
    must("NML-ENG 2.0" in standard, "标准正文版本不匹配")
    conf = read(within(root, "niuma.json"))
    required = {"standard", "product", "owner", "profile", "ai", "memory",
                "backend", "frontend", "contract", "operations"}
    required.update({"vectorDatabase", "cache"})
    must(set(conf) == required, f"声明字段有差异 {sorted(set(conf) ^ required)}")
    must(conf["standard"] == EDITION, "标准版本不匹配")
    for key in ["owner", "product"]:
        field(conf[key], key)
    must(conf["profile"] in ("enterprise", "local"), "profile 必须为 enterprise 或 local")
    must(all(type(conf[k]) is bool for k in ("ai", "memory")), "ai 与 memory 须为布尔值")
    must(conf["cache"] in (None, "redis"), "缓存仅支持 redis 或 null")
    must(conf["vectorDatabase"] in (None, "milvus"),
         "向量数据库统一使用 milvus，未直接使用向量库时显式填写 null")
    must(not conf["memory"] or conf["ai"], "知微链路必须启用 AI 专项检查")
    if conf["product"].lower() == "niumark":
        must(conf["memory"], "知微必须执行切换专项")
    if conf["product"].lower() == "niumagi":
        must(conf["ai"] and conf["memory"], "百应必须启用模型和知微专项")
    within(root, conf["operations"])
    if conf["profile"] == "enterprise":
        must(conf["backend"] is not None or conf["frontend"] is not None,
             "企业工程至少声明一个服务或前端目录")
        within(root, conf["contract"])
        if conf["backend"] is not None:
            rust(within(root, conf["backend"], True))
        if conf["frontend"] is not None:
            web(within(root, conf["frontend"], True))
    if conf["memory"]:
        fixture = within(root, str(BASE / "qa/niumark-switch.json"))
        must(sha(fixture) == "9cbfbc29319b693e3307ab2fcb34de1b9f7fb81cc27793a483d83a5f91e849fb", "切换样例与发布版不一致")
    return conf


def needs(conf):
    gates = GATES + (["AI01"] if conf["ai"] else []) + (MEMORY if conf["memory"] else [])
    if conf["vectorDatabase"] == "milvus":
        gates.append("V01")
    if conf["frontend"] is not None:
        gates.append("UI01")
    if conf["cache"] == "redis":
        gates.append("C01")
    limits = dict(METRICS)
    if conf["memory"]:
        limits["memoryP95Ms"] = 500
    return gates, limits


def template(conf):
    must(conf["profile"] == "enterprise", "本地工程不能生成企业发布证明")
    gates, limits = needs(conf)
    return dict(standard=EDITION, product=conf["product"], commit=None, artifact=None,
                checks={g:dict(passed=False, reviewer=None, report=None, sha256=None)
                        for g in gates},
                metrics={k:None for k in limits}, recoveryDate=None)


def release(conf, path, commit, artifact, today=None):
    must(conf["profile"] == "enterprise", "本地工程不可按企业版发布")
    must(conf["product"].lower() != "niuma-training", "不允许将演示产品作为企业制品发布")
    must(re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", commit), "须传入完整提交 ID")
    must(re.fullmatch(r"sha256:[0-9a-f]{64}", artifact), "须传入发布清单 SHA-256")
    report = read(path)
    gates, limits = needs(conf)
    must(set(report) == set(template(conf)), "证据文件顶层字段不完整或存在未知字段")
    must(report["standard"] == EDITION and report["product"] == conf["product"],
         "产品或标准版本与工程不符")
    must(report["commit"] == commit and report["artifact"] == artifact, "证据与提交或制品不匹配")
    records = report["checks"]
    must(isinstance(records, dict) and set(records) == set(gates), "验收编号不完整或未识别")
    hashes = {}
    for gate in gates:
        item = records[gate]
        must(isinstance(item, dict) and set(item) == {"passed","reviewer","report","sha256"},
             f"{gate} 字段不完整或未识别")
        must(item["passed"] is True, f"{gate} 尚未通过")
        field(item["reviewer"], gate + " 复核人")
        doc = within(path.parent, item["report"])
        must(doc != path.resolve(), "禁止使用证据清单自身作为报告")
        if doc not in hashes:
            hashes[doc] = sha(doc)
        must(item["sha256"] == hashes[doc], f"{gate} 报告校验值不符")
    metrics = report["metrics"]
    must(isinstance(metrics, dict) and set(metrics) == set(limits), "指标集不匹配")
    for key, limit in limits.items():
        n = metrics[key]
        must(type(n) in (int, float) and math.isfinite(n) and 0 <= n <= limit,
             f"{key} 缺失、异常或超过 {limit}")
    date = dt.date.fromisoformat(report["recoveryDate"])
    age = ((today or dt.datetime.now(dt.timezone.utc).date()) - date).days
    must(0 <= age <= 90, "恢复演练日期不在最近 90 天内")
    return len(gates)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["repo", "template", "release"])
    parser.add_argument("--root", type=Path, default=Path.cwd())
    parser.add_argument("--evidence", type=Path)
    parser.add_argument("--commit")
    parser.add_argument("--artifact")
    args = parser.parse_args()
    conf = inspect_repo(args.root)
    if args.action == 'release':
        must(not (args.root / 'migrations/0001_demo_task.sql').exists(), '需移除训练迁移后再做产品发布核验')
        for demo in ['apps/api/src/main.rs', 'crates/tasks/src/lib.rs']:
            source = args.root / demo
            must(not (source.is_file() and 'list_demo' in source.read_text(encoding='utf-8')), '需移除演示 API 和样本实现后再做产品发布核验')
    if args.action == "repo":
        print("通过仓库声明检查", conf["product"], conf["profile"], "未验证运行时行为")
    elif args.action == "template":
        print(json.dumps(template(conf), ensure_ascii=False, indent=2))
    else:
        if not (args.evidence and args.commit and args.artifact):
            parser.error("release 需要 --evidence、--commit 和 --artifact")
        count = release(conf, args.evidence, args.commit, args.artifact)
        print(f"{count} 项报告及指标核对通过，仍须验证可信来源、签名与审批")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError) as e:
        print("未通过", str(e), file=sys.stderr)
        sys.exit(1)
