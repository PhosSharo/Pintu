import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { sentryVitePlugin } from '@sentry/bundler-plugins/vite'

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

function sentryReleaseMetaPlugin(release: string | undefined): Plugin {
  return {
    name: 'nero-sentry-release-meta',
    transformIndexHtml() {
      if (!release) return []
      return [
        {
          tag: 'meta',
          attrs: { name: 'sentry-release', content: release },
          injectTo: 'head',
        },
      ]
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const sentryRelease =
    (
      env.VITE_SENTRY_RELEASE ||
      env.SENTRY_RELEASE ||
      process.env.CF_PAGES_COMMIT_SHA ||
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.GITHUB_SHA ||
      ''
    ).trim() || undefined
  const sentryAuthToken = (env.SENTRY_AUTH_TOKEN || process.env.SENTRY_AUTH_TOKEN || '').trim() || undefined

  return {
    plugins: [
      supabasePreconnectPlugin(env.VITE_SUPABASE_URL),
      sentryReleaseMetaPlugin(sentryRelease),
      react(),
      VitePWA({
      injectRegister: false,
      registerType: 'autoUpdate',
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2,woff,png}'],
        globIgnores: [
          '**/node_modules/**/*',
          'sw.js',
          'workbox-*.js',
          'placeholder-bride-photo/**',
          '**/placeholder-bride-photo/**',
          'templates/**',
          '**/templates/**',
          'template-tamu.xlsx',
          '**/template-tamu.xlsx',
          'paper-grain.png',
          'wax.webp',
          '_routes.json',
          '_headers',
          'assets/PublicInvitation-*.js',
          'assets/PublicAlbumScreen-*.js',
          'assets/CouplePortal*.js',
          'assets/PalembangPapercutTemplate-*.js',
          'assets/KeratonNoir25dTemplate-*.js',
          'assets/IvoryEditorialTemplate-*.js',
          'assets/InvitationRenderer-*.js',
          'assets/InvitationPreloader-*.js',
          'assets/InvitationDesktopStage-*.js',
          'assets/invitation-*.css',
          'assets/album-*.css',
        ],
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
          // Seluruh endpoint Supabase & Sentry wajib NetworkOnly agar respons API/RPC/telemetri
          // tidak pernah di-cache Service Worker.
          ...(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const).map((method) => ({
            urlPattern: ({ url }: { url: URL }) =>
              url.hostname.endsWith('.supabase.co') ||
              url.hostname.endsWith('.sentry.io') ||
              /^\/(?:rest|auth|functions|realtime)\/v1\//i.test(url.pathname),
            method,
            handler: 'NetworkOnly' as const,
          })),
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
    // Tempatkan plugin Sentry paling akhir saat build produksi dengan SENTRY_AUTH_TOKEN
    // agar source map tersembunyi & Debug ID mencakup seluruh transformasi lalu dihapus dari dist/.
    ...(command === 'build' && sentryAuthToken
      ? [
          sentryVitePlugin({
            org: (env.SENTRY_ORG || 'nero-1p').trim(),
            project: (env.SENTRY_PROJECT || 'nero-frontend').trim(),
            authToken: sentryAuthToken,
            release: sentryRelease ? { name: sentryRelease, inject: false } : { inject: false },
          }),
        ]
      : []),
  ],
  }
})
