import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));

// The embeds (/embed/...) are their own small page. In production Express
// serves it (server/src/app.ts); this does the same in development.
const embedPages: Plugin = {
  name: 'embed-pages',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url?.startsWith('/embed/')) req.url = '/embed.html';
      next();
    });
  },
};

// The embeds run on other sites, where they must not install the app or its
// service worker, so the PWA plugin's tags come back out of their page.
const embedWithoutPwa: Plugin = {
  name: 'embed-without-pwa',
  enforce: 'post',
  transformIndexHtml: {
    order: 'post',
    handler: (html, { filename }) =>
      filename.endsWith('embed.html')
        ? html
            .replace(/<link rel="manifest"[^>]*>/, '')
            .replace(/<script id="vite-plugin-pwa[^>]*><\/script>/, '')
        : html,
  },
};

export default defineConfig({
  build: {
    rollupOptions: {
      input: { index: local('index.html'), embed: local('embed.html') },
    },
  },
  plugins: [
    react(),
    embedPages,
    // Installable app whose shell starts offline. Data never goes through
    // the service worker: reviews and word lists live in IndexedDB.
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: '汉语 Hanyu',
        short_name: 'Hanyu',
        description: 'Learn to read and write Chinese with spaced repetition.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#b91c1c',
        background_color: '#ffffff',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'pwa-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Shows the daily reminders.
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        // og.png is only for link previews on other sites.
        globIgnores: ['embed.html', 'assets/embed-*', 'og.png'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/licenses/,
          /^\/embed\//,
          /^\/(credits|privacy|terms)$/,
        ],
      },
    }),
    embedWithoutPwa,
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:5000',
      '/licenses': 'http://localhost:5000',
      '/page-theme.js': 'http://localhost:5000',
      '/credits': 'http://localhost:5000',
      '/privacy': 'http://localhost:5000',
      '/terms': 'http://localhost:5000',
    },
  },
});
