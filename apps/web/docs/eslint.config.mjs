import { config } from '@weldsuite/eslint-config/react-internal'

/** @type {import("eslint").Linter.Config[]} */
const eslintConfig = [
  ...config,
  {
    ignores: ['dist/**', 'node_modules/**', 'src/routeTree.gen.ts'],
  },
  {
    files: ['node/**/*.mjs', 'scripts/**/*.mjs'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly' } },
  },
  {
    // The Node server reads its settings when it starts (PORT, HOST): runtime
    // configuration of the container, not inputs of a cached build. The
    // capture scripts read where the platform and the docs run.
    files: ['node/**', 'scripts/**'],
    rules: { 'turbo/no-undeclared-env-vars': 'off' },
  },
]

export default eslintConfig
