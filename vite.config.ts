import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = process.env['BMW_BACKEND'] ?? 'http://localhost:3000';

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../dist/web',
    emptyOutDir: true,
    target: 'es2023',
    sourcemap: false,
  },
  server: {
    host: 'localhost',
    port: 5173,
    // The backend accepts same-origin requests only, so the dev proxy has to rewrite Host and Origin.
    proxy: { '/api': { target: backend, changeOrigin: true, headers: { origin: backend } } },
  },
});
