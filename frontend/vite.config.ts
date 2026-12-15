import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const metaUrl = (import.meta as unknown as { url: string }).url
const debugAgentSrc = decodeURIComponent(
  metaUrl.replace(/^file:\/\//, '').replace(/\/[^/]+$/, '/../debug-agent/src'),
)

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@debug-agent': debugAgentSrc,
    },
    dedupe: ['react', 'react-dom', 'lucide-react'],
  },
  server: {
    port: 5173,
    fs: {
      allow: ['..'],
    },
  },
})
