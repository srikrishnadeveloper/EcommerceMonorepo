import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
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

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), {
    name: 'build-identity-meta',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { name: 'build-commit', content: commit }, injectTo: 'head' }]
    }
  }],
  server: {
    host: true, // This exposes the dev server to network by default
    port: 5177,
    proxy: {
      // Proxy API requests to backend
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:5001',
        changeOrigin: true,
      },
      // Proxy image requests to backend static server so /images/* works in dev
      '/images': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:5001',
        changeOrigin: true,
      },
    },
  },
  publicDir: '../images', // Serve images from the shared images folder (available at /<filename>)
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
