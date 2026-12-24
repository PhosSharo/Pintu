import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2,woff,png}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [
          /^\/rest\//i,
          /^\/storage\//i,
          /^\/auth\//i,
          /^\/functions\//i,
          /^\/a(\/|$)/i,
        ],
        runtimeCaching: [
          // RPC publik & mutasi Supabase (termasuk host cross-origin) tidak boleh pernah dilayani dari cache SW.
          {
            urlPattern: ({ url }) => /\/rest\/v1\/rpc\//i.test(url.pathname),
            method: 'POST',
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url }) => /\/rest\/v1\/rpc\//i.test(url.pathname),
            method: 'GET',
            handler: 'NetworkOnly',
          },
          // Pembacaan tabel REST Supabase (same-origin maupun cross-origin) selalu segar dari jaringan.
          {
            urlPattern: ({ url }) => /\/rest\/v1\//i.test(url.pathname),
            method: 'GET',
            handler: 'NetworkOnly',
          },
          // Navigasi /a/:slug selalu mengambil app shell segar dari jaringan (tanpa menyimpan
          // cache per slug) dan jatuh ke precached index.html hanya saat benar-benar luring.
          {
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' && /^\/a(\/|$)/i.test(url.pathname),
            handler: 'NetworkOnly',
            options: {
              precacheFallback: {
                fallbackURL: 'index.html',
              },
            },
          },
        ],
      },
      manifest: {
        name: 'Pintu - Penataan Tamu & Check-in Resepsi',
        short_name: 'Pintu',
        description: 'Atur meja tamu dan check-in di pintu resepsi pernikahan, tanpa internet.',
        lang: 'id',
        theme_color: '#4E8A6E',
        background_color: '#FAF7F4',
        display: 'standalone',
        orientation: 'landscape',
        icons: [
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
