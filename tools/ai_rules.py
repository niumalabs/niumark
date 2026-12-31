#!/usr/bin/env python3
"""Keep editor entry points in sync with the reviewed root AGENTS.md. Default to read-only."""
import argparse
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
HEADER = "<!-- Generated from AGENTS.md by tools/ai_rules.py. Edit the source only. -->\n"


def adapters(root):
    source = (root / "AGENTS.md").read_text(encoding="utf-8")
    for key in ("NML-ENG 2.0", "standards/niuma/STANDARD.md", "docs/components.md",
                "@niumalabs/ui", "standards/niuma/check.py repo", "niuma.json"):
        if key not in source:
            raise ValueError("根规则缺少 " + key)
    if len(source.encode("utf-8")) > 30000:
        raise ValueError("请精简根规则，将细节移入模块文档")
    for key in ("docs/components.md", "standards/niuma/STANDARD.md",
                "standards/niuma/templates/ai-task.md", "niuma.json"):
        if not (root / key).is_file():
            raise ValueError("规则引用不存在 " + key)
    cursor = "---\ndescription: NiumaLabs enterprise engineering standard\nalwaysApply: true\n---\n"
    def relative(prefix):
        return source.replace("](standards/", "](" + prefix + "standards/").replace("](docs/", "](" + prefix + "docs/")
    return {
        ".github/copilot-instructions.md": HEADER + relative("../"),
        ".cursor/rules/niuma.mdc": cursor + HEADER + relative("../../"),
        "CLAUDE.md": HEADER + "@AGENTS.md\n",
    }


def verify(root, write=False):
    changed = []
    for rel, expected in adapters(root).items():
        path = root / rel
        if not path.resolve().is_relative_to(root.resolve()) or path.is_symlink():
            raise ValueError("规则路径不安全 " + rel)
        if path.is_file() and path.read_text(encoding="utf-8") == expected:
            continue
        changed.append(rel)
        if write:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(expected, encoding="utf-8", newline="\n")
    return changed


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="从根规则刷新受管入口")
    args = parser.parse_args()
    try:
        diff = verify(ROOT, args.write)
    except (OSError, ValueError) as exc:
        sys.exit(str(exc))
    if diff and not args.write:
        sys.exit("AI 规则入口不一致 " + ", ".join(diff) + "。审查后运行 python3 tools/ai_rules.py --write")
    print("AI 协作入口已同步", *diff)
