import { defineConfig } from 'vitest/config'
import path from 'node:path'

const alias = [{ find: /^@\//, replacement: path.resolve(__dirname) + '/' }]

export default defineConfig({
  resolve: { alias },
  test: {
    globals: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['lib/**/*.test.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'db',
          environment: 'node',
          include: ['tests/db/**/*.test.ts'],
          testTimeout: 60000,
          // dotenv/config no falla si .env.test no existe
          setupFiles: ['dotenv/config'],
        },
      },
    ],
  },
})
