"""Build the frozen renderer separately and leave the normal target on React."""
import os
from pathlib import Path
from shutil import copy2
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
build = ["cargo", "build", "--release", "--locked", "-p", "niumark"]
subprocess.run(["npm", "run", "build:legacy"], check=True, cwd=ROOT)
with TemporaryDirectory() as tmp:
    binary = Path(tmp) / "niumark-legacy"
    try:
        subprocess.run([*build, "--features", "legacy-ui"], check=True, cwd=ROOT)
        copy2(ROOT / "target/release/niumark", binary)
    finally:
        subprocess.run(build, check=True, cwd=ROOT)
    for test in ["browser", "codex-browser"]:
        subprocess.run(["node", f"test/{test}.mjs"], check=True, cwd=ROOT,
                       env=dict(os.environ, NIUMARK_TEST_BIN=str(binary)))
