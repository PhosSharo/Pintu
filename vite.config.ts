import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

function supabasePreconnectPlugin(rawSupabaseUrl: string | undefined): Plugin {
  let origin: string | null = null
  if (rawSupabaseUrl) {
    try {
      const parsed = new URL(rawSupabaseUrl.trim())
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
      if (parsed.protocol === 'https:' && !isLocal) {
        origin = parsed.origin
      }
    } catch {
      origin = null
    }
  }
  return {
    name: 'nero-supabase-preconnect',
    transformIndexHtml() {
      if (!origin) return []
      return [
        {
          tag: 'link',
          attrs: { rel: 'preconnect', href: origin, crossorigin: '' },
          injectTo: 'head-prepend',
        },
        {
          tag: 'link',
          attrs: { rel: 'dns-prefetch', href: origin },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [
      supabasePreconnectPlugin(env.VITE_SUPABASE_URL),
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
          /^\/robots\.txt$/i,
          /^\/sitemap\.xml$/i,
          /^\/rest\//i,
          /^\/storage\//i,
          /^\/auth\//i,
          /^\/functions\//i,
          /^\/a(\/|$)/i,
          /^\/bride(\/|$)/i,
          /^\/(?:[^/]+\/)?(?:[^/]+\/)?i\/[^/]+/i,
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
          // Navigasi Undangan Digital (/i/:token, /<guest>/i/:token, /<couple>/<guest>/i/:token)
          // memakai NetworkFirst berbatas 2 detik + fallback precache agar HP tamu selalu mendapat
          // HTML terbaru (tidak pernah memakai cache lama yg keliru membuka layar Masuk Kode), namun
          // tetap sub-detik & aman offline di lokasi acara untuk Kartu QR Hari-H.
          {
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' &&
              /^\/(?:[^/]+\/)?(?:[^/]+\/)?i\/[^/]+/i.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'invitation-nav-v1',
              networkTimeoutSeconds: 2,
              precacheFallback: {
                fallbackURL: 'index.html',
              },
            },
          },
          // Navigasi /a/:slug dan /bride/:slug selalu mengambil app shell segar dari jaringan.
          {
            urlPattern: ({ request, url }) =>
              request.mode === 'navigate' && (/^\/a(\/|$)/i.test(url.pathname) || /^\/bride(\/|$)/i.test(url.pathname)),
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
        name: 'NERO - Penataan Tamu & Check-in Resepsi',
        short_name: 'NERO',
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
  }
})
