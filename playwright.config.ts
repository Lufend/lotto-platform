import { defineConfig, devices } from '@playwright/test'

// `*.localhost` resuelve a 127.0.0.1 en Chromium. Requiere .env.local, el seed (`npm run db:seed`)
// y los usuarios del panel (`npm run e2e:users`). Hosts: `demo.localhost` (cliente demo, baseURL),
// `panel.localhost` (PLATFORM_DOMAIN: landing y /super, ver PLATFORM_URL en e2e/admin-helpers.ts) y
// `<slug>.localhost` de los clientes que crea e2e/super.spec.ts.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://demo.localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    // Inicia sesión una vez por rol del panel y guarda storageState en e2e/.auth/ (ver admin-helpers.ts).
    { name: 'setup', testMatch: /.*\.setup\.ts$/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'] },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
