import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import skillDownload from './scripts/skill-download.mjs'
import routePreload from './scripts/route-preload.mjs'
import openPlatformGuide from './scripts/open-platform-guide.mjs'
import precompressAssets from './scripts/precompress-assets.mjs'

export default defineConfig(({ mode }) => {
const env = loadEnv(mode, process.cwd(), '')
const apiPort = process.env.API_PORT || env.API_PORT || '8000'
return {
  plugins: [react(), skillDownload(), openPlatformGuide(), routePreload(), precompressAssets()],
  server: {
    host: '127.0.0.1', port: Number(process.env.PORT || env.PORT || 3000), strictPort: true,
    proxy: {
      '/api': `http://127.0.0.1:${apiPort}`,
      '/oauth/token': `http://127.0.0.1:${apiPort}`,
      '/oauth/register': `http://127.0.0.1:${apiPort}`,
      '/.well-known/oauth-authorization-server': `http://127.0.0.1:${apiPort}`,
      '/.well-known/oauth-protected-resource': `http://127.0.0.1:${apiPort}`,
      '^/mcp$': `http://127.0.0.1:${apiPort}`,
      '/resources': `http://127.0.0.1:${apiPort}`,
    },
  },
  build: {
    rollupOptions: { output: { manualChunks: { charts: ['echarts'], react: ['react', 'react-dom/client', 'react-router-dom'] } } },
  },
}})
