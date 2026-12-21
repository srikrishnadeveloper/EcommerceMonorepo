import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { execSync } from 'child_process'

// Build identity: bake the exact commit into deployed HTML so production
// freshness is verifiable with one curl instead of invisible.
function buildCommit() {
  try {
    const sha = execSync('git rev-parse --short=10 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    // Cloud builds (VERCEL=1) clone the pinned commit themselves — any git-status
    // noise there is packing artifacts, not developer dirt. The dirty guard exists
    // to catch uncommitted LOCAL builds masquerading as exact commits.
    if (process.env.VERCEL) return sha
    const raw = execSync('git status --porcelain', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    // vite drops a timestamped temp bundle next to TypeScript configs while
    // evaluating them — that artifact is the build itself, not user dirt.
    const dirty = raw.split('\n').filter((l) => l && !/vite\.config\.[cm]?[jt]s\.timestamp-/.test(l)).join('\n').trim()
    return dirty ? `${sha}-dirty` : sha
  } catch {
    return 'unknown'
  }
}
const commit = buildCommit()
import { fileURLToPath } from 'node:url'

// https://vite.dev/config/
const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Backend target is env-overridable: the local harness runs the backend on
// 5099, a stock dev checkout on 5001 — hardcoding either strands the other
// (found in first admin browser audit 2026-12-19: proxy pointed at dead 5001).
const backendTarget = process.env.ADMIN_PROXY_TARGET || 'http://localhost:5001'

export default defineConfig({
  plugins: [react()].concat([{
    name: 'build-identity-meta',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'build-commit', content: commit }, injectTo: 'head' }]
    }
  }]),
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
