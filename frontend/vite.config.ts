import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { defineConfig } from 'vitest/config'
export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    proxy: {
      '/v1': {
        target: process.env.VITE_DEMO_PROXY_TARGET || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  test: { environment: 'jsdom', include: ['tests/unit/**/*.test.{ts,tsx}'], restoreMocks: true },
})
