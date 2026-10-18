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
  // `next dev` compila rutas al vuelo y lee la BD de staging: con 5 workers algunas respuestas tardan 5–8 s
  // (medido en el log del servidor), más que los 5 s por defecto de `expect`. Son esperas por condición, no
  // reintentos: una aserción que pasa no espera de más.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://demo.localhost:3000',
    // En CI sin trazas: graban lo tecleado (contraseñas E2E), cookies y tokens de sesión (ops/README.md §1).
    trace: process.env.CI ? 'off' : 'on-first-retry',
  },
  projects: [
    // Inicia sesión una vez por rol del panel y guarda storageState en e2e/.auth/ (ver admin-helpers.ts).
    { name: 'setup', testMatch: /.*\.setup\.ts$/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, dependencies: ['setup'], testIgnore: /perf\.spec\.ts$/ },
    // Mediciones de rendimiento: después de toda la suite (sin carga de otros workers en el servidor de dev ni
    // en la BD de staging). Si `chromium` falla, Playwright no corre este proyecto.
    { name: 'perf', use: { ...devices['Desktop Chrome'] }, dependencies: ['chromium'], testMatch: /perf\.spec\.ts$/ },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
