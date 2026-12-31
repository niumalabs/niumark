"""Synthetic tests for check.py only. No product or network is used."""
import datetime as dt
import importlib.util
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

HERE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("validator", HERE / "check.py")
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
COMMIT = "a" * 40
ARTIFACT = "sha256:" + "c" * 64
TODAY = dt.date(2026, 12, 31)


class ValidatorTest(unittest.TestCase):
    def put(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
        return path

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.put("AGENTS.md", "NML-ENG 2.0 standards/niuma/STANDARD.md")
        self.put("standards/niuma/STANDARD.md", "NML-ENG 2.0")
        fixture = HERE / "qa/niumark-switch.json"
        self.put("standards/niuma/qa/niumark-switch.json", fixture.read_text(encoding="utf-8"))
        self.put("docs/operations.md", "synthetic test only")
        self.put("contracts/openapi.yaml", "openapi: 3.1.1")
        self.put("Cargo.lock", "# Synthetic lock for validator test")
        self.put("Cargo.toml", '[workspace.package]\nedition="2024"\n[workspace.dependencies]\n'
                 + "".join(f'{x}="*"\n' for x in v.BACK))
        self.put("rust-toolchain.toml", '[toolchain]\nchannel="1.90.0"')
        scripts = {s: "test-only" for s in ("check:contract", "lint", "typecheck", "test:unit", "build", "test:e2e")}
        self.put("web/package.json", {"devDependencies": dict.fromkeys(v.FRONT, "*"), "scripts": scripts})
        self.put("web/package-lock.json", {})
        self.put("web/tsconfig.json", {"compilerOptions":{"strict":True}})
        self.put("web/.node-version", "24.0.0")
        self.conf = dict(standard="2.0", product="niuMark", owner="team", profile="enterprise",
                         ai=True, memory=True, cache=None, vectorDatabase="milvus", backend=".", frontend="web",
                         contract="contracts/openapi.yaml", operations="docs/operations.md")
        self.put("niuma.json", self.conf)
        self.result = v.template(self.conf)
        out = self.put("evidence/test.txt", "Synthetic report for unit tests only")
        self.result.update(commit=COMMIT, artifact=ARTIFACT, recoveryDate=TODAY.isoformat())
        for check in self.result["checks"].values():
            check.update(passed=True, reviewer="ci-test", report="test.txt", sha256=v.sha(out))
        self.result["metrics"] = v.needs(self.conf)[1]

    def run_check(self):
        self.put("niuma.json", self.conf)
        profile = v.inspect_repo(self.root)
        path = self.put("evidence/release.json", self.result)
        return v.release(profile, path, COMMIT, ARTIFACT, TODAY)

    def test_complete(self):
        self.assertEqual(self.run_check(), 30)

    def test_non_ai(self):
        self.conf.update(product="ops", ai=False, memory=False, frontend=None, vectorDatabase=None)
        self.result.update(product="ops", checks={k:self.result["checks"][k] for k in v.GATES})
        del self.result["metrics"]["memoryP95Ms"]
        self.assertEqual(self.run_check(), 10)

    def test_local_cannot_release(self):
        self.conf["profile"] = "local"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_vector_database_choice(self):
        for db in ("other-engine", " ", "", True, 0):
            self.conf["vectorDatabase"] = db
            with self.assertRaises(v.Invalid):
                self.run_check()

    def test_vector_scope_explicit(self):
        del self.conf["vectorDatabase"]
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_milvus_needs_evidence(self):
        del self.result["checks"]["V01"]
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_client_only(self):
        self.conf["vectorDatabase"] = None
        del self.result["checks"]["V01"]
        self.assertEqual(self.run_check(), 29)

    def test_training_cannot_ship(self):
        self.conf["product"] = self.result["product"] = "niuma-training"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_other_cache_forbidden(self):
        self.conf.update(cache="other-cache")
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_redis_gate(self):
        self.conf.update(cache="redis")
        with self.assertRaises(v.Invalid):
            self.run_check()
        self.result["checks"]["C01"] = dict(self.result["checks"]["G02"])
        self.assertEqual(self.run_check(),31)

    def test_strict_types(self):
        self.put("web/tsconfig.json", {"compilerOptions":{"strict":False}})
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_no_extra_ui(self):
        pkg=v.read(self.root / "web/package.json")
        pkg["devDependencies"]["antd"]="1"
        self.put("web/package.json",pkg)
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_ui_report(self):
        del self.result["checks"]["UI01"]
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_missing_shared(self):
        pkg=v.read(self.root / "web/package.json")
        del pkg["devDependencies"]["@niumalabs/ui"]
        self.put("web/package.json",pkg)
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_wrong_shadcn(self):
        self.put("web/packages/ui/package.json",{"name":"@niumalabs/ui"})
        self.put("web/packages/ui/components.json",{"rsc":True, "tsx":True})
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_memory_disabled(self):
        self.conf["memory"] = False
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_missing_lock(self):
        (self.root / "Cargo.lock").unlink()
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_bad_node_pin(self):
        self.put("web/.node-version", "latest")
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_unset_owner(self):
        self.conf["owner"] = "TODO-team"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_changed_fixture(self):
        self.put("standards/niuma/qa/niumark-switch.json", {})
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_missing_case(self):
        del self.result["checks"]["NM-07"]
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_false_like_value(self):
        self.result["checks"]["G03"]["passed"] = "true"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_commit_or_artifact(self):
        for key in ("commit", "artifact"):
            old = self.result[key]
            self.result[key] = old[:-1] + "f"
            with self.assertRaises(v.Invalid):
                self.run_check()
            self.result[key] = old

    def test_missing_file(self):
        (self.root / "evidence/test.txt").unlink()
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_changed_report(self):
        self.put("evidence/test.txt", "changed")
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_escape(self):
        self.result["checks"]["G01"]["report"] = "../niuma.json"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_symlink(self):
        try:
            (self.root / "evidence/alias.txt").symlink_to("test.txt")
        except OSError:
            self.skipTest("symlinks unavailable")
        self.result["checks"]["G01"]["report"] = "alias.txt"
        with self.assertRaises(v.Invalid):
            self.run_check()

    def test_invalid_measurements(self):
        for key, value in v.needs(self.conf)[1].items():
            for invalid in (value + 0.01, -1, float("nan"), True, None):
                self.result["metrics"][key] = invalid
                with self.assertRaises(v.Invalid):
                    self.run_check()
            self.result["metrics"][key] = value

    def test_dr_age(self):
        for age in (91, -1):
            self.result["recoveryDate"] = (TODAY - dt.timedelta(days=age)).isoformat()
            with self.assertRaises(v.Invalid):
                self.run_check()

    def test_duplicate_keys(self):
        with self.assertRaises(v.Invalid):
            v.read(self.put("dup.json", '{"standard":1,"standard":2}'))

    def test_blank_template(self):
        self.result = v.template(self.conf)
        with self.assertRaises(v.Invalid):
            self.run_check()


if __name__ == "__main__":
    unittest.main()
