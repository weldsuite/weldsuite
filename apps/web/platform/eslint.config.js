import { config } from "@weldsuite/eslint-config/react-internal"

import { a11yStrictConfig } from "./eslint/a11y-strict.mjs"

/** @type {import("eslint").Linter.Config} */
export default [
  ...config,
  {
    ignores: [
      "dist/**",
      "src/routeTree.gen.ts",
      "public/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
      "e2e/**",
      "*.config.ts",
      "*.config.js",
    ],
  },
  {
    // FE-013: `/w/{workspace}` links go through lib/workspace-url, which
    // encodes the ref and keeps one place that knows the prefix.
    ignores: ["lib/workspace-url.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TemplateLiteral > TemplateElement:first-child[value.raw=/^\\/w\\/$/]",
          message: "Build /w/{workspace} paths with workspacePath() from @/lib/workspace-url.",
        },
        {
          selector: "BinaryExpression[operator='+'][left.value='/w/']",
          message: "Build /w/{workspace} paths with workspacePath() from @/lib/workspace-url.",
        },
      ],
    },
  },
  // TASK-1184: modules whose accessibility pass is done. The shared config
  // makes these warnings too; lib/a11y/a11y-strict.test.ts is the blocking check.
  a11yStrictConfig,
]
