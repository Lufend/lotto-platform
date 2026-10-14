import { defineConfig } from 'vitest/config'
import path from 'node:path'

const alias = [
  { find: /^@\//, replacement: path.resolve(__dirname) + '/' },
  { find: /^server-only$/, replacement: path.resolve(__dirname, 'tests/stubs/server-only.ts') },
]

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
          // El pooler de sesión de Supabase limita a 15 clientes: los archivos corren en serie.
          fileParallelism: false,
          // dotenv/config no falla si .env.test no existe
          setupFiles: ['dotenv/config', './tests/db/setup-next-cache.ts'],
        },
      },
    ],
  },
})
