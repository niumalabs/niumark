import { mkdtempSync, readFileSync, rmSync, readdirSync, statSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { tmpdir } from "node:os"
import assert from "node:assert/strict"
const folder = mkdtempSync(join(tmpdir(), "niuma-gen-"))
function contents(root) {
  return readdirSync(root, { recursive: true })
    .sort()
    .filter((f) => statSync(join(root, f)).isFile())
    .map((f) => [f, readFileSync(join(root, f), "utf8").replaceAll("\r\n", "\n")])
}
try {
  const meta = JSON.parse(readFileSync("node_modules/@hey-api/openapi-ts/package.json", "utf8"))
  const bin = typeof meta.bin === "string" ? meta.bin : meta.bin["openapi-ts"]
  const result = spawnSync(
    process.execPath,
    [
      join("node_modules/@hey-api/openapi-ts", bin),
      "-i",
      "../contracts/openapi.json",
      "-o",
      folder,
    ],
    { stdio: "inherit" },
  )
  assert.equal(result.status, 0, "生成客户端失败")
  assert.deepEqual(
    contents("src/api/generated"),
    contents(folder),
    "接口契约与客户端不一致，请运行 npm run generate 并审阅差异",
  )
} finally {
  rmSync(folder, { recursive: true, force: true })
}
