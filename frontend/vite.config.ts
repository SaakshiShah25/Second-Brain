import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/icon-192.png', 'icons/icon-512.png'],
      workbox: {
        // The push + notification-click handlers for the task reminders (public/push-sw.js).
        importScripts: ['push-sw.js'],
        // The note PDF export (src/lib/notePdf.ts) loads jsPDF and its add-ons only when used -
        // keep them out of the install download; they're cached the first time someone exports.
        globIgnores: ['**/jspdf*.js', '**/html2canvas*.js', '**/purify*.js', '**/index.es-*.js'],
        // Geist (index.html) comes from Google Fonts - cache it so an
        // installed app keeps its typography offline.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/(fonts\/.*\.ttf|assets\/jspdf[^/]*\.js)$/.test(url.pathname),
            handler: 'CacheFirst',
            options: { cacheName: 'pdf-export', expiration: { maxEntries: 6 } },
          },
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts',
              expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      manifest: {
        name: 'MyConfía',
        short_name: 'MyConfía',
        description: 'Your notes and tasks, organised by initiative',
        theme_color: '#faf6f0',
        background_color: '#faf6f0',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        // "Share to MyConfía" from another app (Android, once installed). Sent as a POST so what is shared is never in an
        // address; public/push-sw.js keeps it on the phone and opens /share.
        share_target: {
          action: '/share',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
            files: [{ name: 'files', accept: ['image/*', 'application/pdf', 'text/plain', '.doc', '.docx', '.ppt', '.pptx', '.xls', '.xlsx', '.csv'] }],
          },
        },
        // Long-press the app icon (Android) for these: straight into a screen, no app-launch detour.
        shortcuts: [
          // "?a=1": a bare tab address is sent Home (components/Layout.tsx).
          { name: 'Speak', short_name: 'Speak', url: '/?mic=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'To-dos', short_name: 'To-dos', url: '/today?a=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Record a meeting', short_name: 'Meeting', url: '/meetings?record=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
          { name: 'Spaces', short_name: 'Spaces', url: '/notes?a=1', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
        ],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
