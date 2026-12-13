import { randomBytes } from 'node:crypto'
import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  timeout: 100000,
  use: {
    actionTimeout: 5000,
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1440, height: 960 },
    screenshot: 'only-on-failure',
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: [
    {
      command: process.env.FLASH_GO_TEST_API || 'cd ../backend && go run ./cmd/server',
      url: 'http://127.0.0.1:8080/healthz',
      timeout: 120000,
      env: {
        AES_KEY: randomBytes(32).toString('base64'),
        DYNAMODB_TABLE: '',
        R2_ACCOUNT_ID: '',
        FLASH_GO_DEV_AUTH: '1',
        LISTEN_ADDR: '127.0.0.1:8080',
      },
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --strictPort',
      url: 'http://127.0.0.1:5173',
      env: { VITE_API_BASE_URL: '/v1', VITE_COGNITO_DOMAIN: '', VITE_EMAIL_OTP: 'false' },
    },
  ],
})
