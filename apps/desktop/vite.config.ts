import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // The docs workspace may hoist React 18; the desktop must use one React 19 instance.
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    watch: { ignored: ['**/src-tauri/**'] },
    port: 1420,
    strictPort: true,
  },
  clearScreen: false,
});
