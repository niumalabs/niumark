import js from "@eslint/js"
import ts from "typescript-eslint"
import hooks from "eslint-plugin-react-hooks"
export default ts.config(
  { ignores: ["src/api/generated/**"] },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["**/*.tsx", "**/*.ts"],
    plugins: { "react-hooks": hooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@niumalabs/ui/src/*", "**/packages/ui/src/*"],
              message: "从 @niumalabs/ui 公开入口引用。",
            },
          ],
        },
      ],
    },
  },
)
