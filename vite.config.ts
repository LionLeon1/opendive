import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@core': path.resolve(__dirname, 'src/core'),
      '@renderer': path.resolve(__dirname, 'src/renderer'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        overlay: path.resolve(__dirname, 'src/renderer/index.html'),
        commandbar: path.resolve(__dirname, 'src/renderer/commandbar.html'),
        safety: path.resolve(__dirname, 'src/renderer/safety.html'),
        settings: path.resolve(__dirname, 'src/renderer/settings.html'),
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
