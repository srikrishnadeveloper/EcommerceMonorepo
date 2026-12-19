import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// https://vite.dev/config/
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Backend target is env-overridable: the local harness runs the backend on
// 5099, a stock dev checkout on 5001 — hardcoding either strands the other
// (found in first admin browser audit 2026-12-19: proxy pointed at dead 5001).
const backendTarget = process.env.ADMIN_PROXY_TARGET || 'http://localhost:5001'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    port: 8091,
    proxy: {
      // Proxy core backend APIs (running on 5001)
      '/siteconfig-api': {
        target: backendTarget,
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/siteconfig-api/, '/api'),
      },
      // Proxy analytics API
      '/api': {
        target: backendTarget,
        changeOrigin: true,
      },
      // Proxy image requests to backend static server
      '/images': {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
})
