import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwind(), mode === 'staging' && cloudflare()],
  server: { watch: { ignored: ['**/.cache/**', '**/.venv/**', '**/.pnpm-store/**', '**/output/**'] } },
  test: { include: ['tests/**/*.test.ts', 'src/**/*.test.ts'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 950,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
            { name: 'ui', test: /node_modules[\\/](react|react-dom|lucide-react|zustand)[\\/]/ },
          ],
        },
      },
    },
  },
}))
