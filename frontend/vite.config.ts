import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Local API target. Override with API_TARGET when port 3000 is already in use.
const API_TARGET = process.env.API_TARGET || 'http://localhost:3000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: API_TARGET,
        changeOrigin: true,
      },
      '/uploads': {
        target: API_TARGET,
        changeOrigin: true,
      },
    },
  },
})
