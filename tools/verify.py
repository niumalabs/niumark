"""Run the NML-ENG checks and NiuMark regression suite with synthetic data only."""
import argparse
import os
from pathlib import Path
import subprocess
import sys

parser = argparse.ArgumentParser()
parser.add_argument("--postgres", action="store_true",
                    help="Create a disposable PostgreSQL 18 container and run the browser integration")
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]

def run(*cmd, env=None):
    print("+", *cmd, flush=True)
    subprocess.run(cmd, check=True, cwd=root, env=env)

run(sys.executable, "-I", "-B", "standards/niuma/check.py", "repo")
run(sys.executable, "-I", "-B", "tools/ai_rules.py")
run(sys.executable, "-I", "-B", "-m", "unittest", "discover", "-s", "standards/niuma/tests")
for name in ("check:contract", "lint", "test:unit"):
    run("npm", "--prefix", "web", "run", name)
run("npm", "run", "build")
run("cargo", "fmt", "--all", "--", "--check")
run("cargo", "clippy", "--workspace", "--release", "--all-targets", "--locked", "--", "-D", "warnings")
run("cargo", "test", "--workspace", "--release", "--locked")
run("cargo", "build", "--workspace", "--release", "--locked")
run("node", "--test", *sorted(str(p.relative_to(root)) for p in (root / "test").glob("*.test.mjs")))
run("npm", "--prefix", "web", "run", "test:e2e")
if args.postgres:
    run(sys.executable, "-I", "-B", "tools/postgres_test.py", env=dict(os.environ, NML_BROWSER_TEST="1", NML_CHECK_PORTABILITY="1", NIUMARK_TEST_BIN=str(root / "target/release/niumark")))
else:
    print("PostgreSQL 专项未运行。传入 --postgres 创建一次性容器并测试。")
print("选定的开发检查通过。发布仍需独立验收。")
