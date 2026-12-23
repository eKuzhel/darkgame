import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const dir = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [vue()],

  resolve: {
    alias: {
      '@images': dir('./src/assets/images'),
      '@': dir('./src'),
    },
  },

  css: {
    preprocessorOptions: {
      scss: {
        api: 'modern',
        // стили собраны на @import, а не на @use
        silenceDeprecations: ['import', 'global-builtin', 'if-function'],
      },
    },
  },

  server: {
    proxy: { '/api': process.env.API || 'http://127.0.0.1:8080' },
  },

  build: {
    target: ['es2020', 'safari15', 'chrome100', 'firefox100'],
    // Three.js около 700 КБ, грузится отдельно и меняется реже игры
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks: (id) => (id.includes('/node_modules/three/') ? 'three' : null),
      },
    },
  },
});
