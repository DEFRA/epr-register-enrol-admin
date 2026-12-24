import { availableParallelism } from 'node:os'

import { defineConfig, configDefaults } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // RA-941: vitest defaults to one worker per core less one for a run (31 on
    // a 32-core machine, about 0.5 GB each) and half the cores in watch mode.
    // This cap of 8 applies to both, so watch mode can now use more workers
    // than before; a 4-vCPU CI runner keeps 3. VITEST_MAX_WORKERS overrides.
    maxWorkers: Math.min(8, Math.max(1, availableParallelism() - 1)),
    clearMocks: true,
    setupFiles: ['.vite/setup-files.js'],
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'lcov', 'json-summary'],
      include: ['src/**/*.js'],
      exclude: [
        ...configDefaults.exclude,
        '.public',
        'coverage',
        'postcss.config.js',
        'stylelint.config.js',
        'vitest.config.js',
        '.sonarlint',
        'babel.config.cjs'
      ],
      // 100% and no source exclusions: code that no test can run is dead
      // and gets deleted (see AGENTS.md, Testing).
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100
      }
    }
  }
})
