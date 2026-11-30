import { defineConfig } from 'vitest/config'

// The content and server tests run in Node, without the app's Vite plugins.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
