"""Exercise only a new PostgreSQL 18 container. Never use a developer database."""
import os
from pathlib import Path
import secrets
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
IMAGE = "postgres@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5"
password = secrets.token_hex(32)
env = dict(os.environ, POSTGRES_PASSWORD=password)

def docker(*args, check=True):
    return subprocess.run(["docker", *args], env=env, check=check, capture_output=True, text=True)

cid = docker("run", "--rm", "-d", "-p", "127.0.0.1::5432", "--tmpfs", "/var/lib/postgresql",
             "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=niumark_test", IMAGE).stdout.strip()
try:
    port = docker("port", cid, "5432/tcp").stdout.strip().split(":")[-1]
    for _ in range(90):
        if docker("exec", cid, "pg_isready", "-h", "127.0.0.1", "-U", "postgres",
                  "-d", "niumark_test", check=False).returncode == 0:
            break
        time.sleep(0.5)
    else:
        raise RuntimeError("PostgreSQL did not start")
    env["NML_TEST_DATABASE_URL"] = f"postgres://postgres:{password}@127.0.0.1:{port}/niumark_test"
    subprocess.run(["cargo", "test", "--release", "--locked", "-p", "niumark-api",
                    "--test", "postgres", "--", "--ignored"], check=True, env=env, cwd=ROOT)
finally:
    docker("stop", "--time", "3", cid)
