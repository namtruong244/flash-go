import { defineConfig } from '@playwright/test'

function port(value: string | undefined, fallback: number) {
  const p = value || String(fallback)
  if (!/^[1-9][0-9]{0,4}$/.test(p) || Number(p) > 65535) throw Error('Invalid local demo port')
  return p
}
const apiPort = port(process.env.FLASH_GO_DEMO_API_PORT, 8080)
const webPort = port(process.env.FLASH_GO_DEMO_WEB_PORT, 5173)
const origin = 'http://127.0.0.1:' + webPort
const apiOrigin = 'http://127.0.0.1:' + apiPort
export default defineConfig({
  testDir: 'tests/demo',
  workers: 1,
  timeout: 50_000,
  use: {
    baseURL: origin,
    viewport: { width: 1440, height: 960 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: process.env.FLASH_GO_TEST_API || 'cd ../backend && go run ./cmd/server',
      url: apiOrigin + '/v1/demo/status',
      timeout: 120_000,
      env: {
        FLASH_GO_DEV_AUTH: '1',
        FLASH_GO_DEMO: '1',
        DYNAMODB_TABLE: '',
        DYNAMODB_ENDPOINT: '',
        FLASH_GO_LOCAL_DATA: '',
        LISTEN_ADDR: '127.0.0.1:' + apiPort,
        FLASH_GO_DEMO_ORIGIN: origin,
      },
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --strictPort --port ' + webPort,
      url: origin,
      env: {
        VITE_DEMO_MODE: '1',
        VITE_DEMO_PROXY_TARGET: apiOrigin,
        VITE_COGNITO_DOMAIN: '',
        VITE_API_BASE_URL: '/v1',
        VITE_EMAIL_OTP: 'false',
      },
    },
  ],
})
