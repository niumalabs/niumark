import ts from "typescript"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, posix } from "node:path"

const violations = []
for (const base of ["src", "packages/ui/src"]) {
  if (!existsSync(base)) continue
  const shared = base === "packages/ui/src"
  for (const path of readdirSync(base, { recursive: true })) {
    const file = join(base, path).replaceAll("\\", "/")
    if (!/\.tsx?$/.test(file) || file.startsWith("src/api/generated/")) continue
    const code = readFileSync(file, "utf8")
    const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true)
    const record = (node, msg) =>
      violations.push(
        file + ":" + (tree.getLineAndCharacterOfPosition(node.getStart()).line + 1) + " " + msg,
      )
    function visit(node) {
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0]
            : null
      if (spec && ts.isStringLiteral(spec)) {
        const raw = spec.text
        const resolved = raw.startsWith(".")
          ? posix.normalize(posix.join(dirname(file), raw))
          : raw.replace(/^@\//, "src/").replace(/^@ui\//, "packages/ui/src/")
        if (
          shared &&
          (resolved.startsWith("src/") ||
            resolved.startsWith("@tanstack/react-query") ||
            resolved.startsWith("../"))
        )
          record(node, "共享 UI 不得依赖业务或请求层")
        if (
          !shared &&
          (resolved.startsWith("packages/ui/") ||
            (resolved.startsWith("@niumalabs/ui/") && resolved !== "@niumalabs/ui/theme.css"))
        )
          record(node, "请使用 UI 公开导出")
        const from = file.match(/^src\/features\/([^/]+)/)?.[1]
        const to = resolved.match(/^src\/features\/([^/]+)/)?.[1]
        if (from && ((to && from !== to) || resolved.startsWith("src/app/")))
          record(node, "跨功能行为请在应用层组合")
        if (shared && ts.isImportDeclaration(node) && raw.startsWith("@niumalabs/ui"))
          record(node, "共享包内部禁止反向引用自己的包入口")
      }
      if (shared && ts.isCallExpression(node) && node.expression.getText() === "fetch")
        record(node, "共享组件不直接请求业务接口")
      if (!shared && ts.isStringLiteralLike(node) && /#[\da-f]{3,8}\b/i.test(node.text))
        record(node, "请使用主题变量")
      ts.forEachChild(node, visit)
    }
    visit(tree)
  }
}
if (violations.length) {
  console.error(violations.join("\n"))
  process.exitCode = 1
} else console.log("UI 与功能模块静态边界检查通过")
