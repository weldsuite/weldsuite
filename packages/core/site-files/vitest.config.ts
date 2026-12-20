import { defineConfig } from 'vitest/config';

// The SonarQube scan's coverage (scripts/sonar-coverage.mjs) runs a
// workspace's tests only when it has this file and @vitest/coverage-v8.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    coverage: { provider: 'v8', include: ['src/**'] },
  },
});
