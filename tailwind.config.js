/** Semua warna dipetakan ke variabel CSS di src/index.css — ubah palet di sana. */
// color-mix mendukung modifier opasitas (mis. bg-ink/40) walau variabel berupa hex.
const v = (name) => `color-mix(in srgb, var(--${name}) calc(<alpha-value> * 100%), transparent)`

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: v('bg-canvas'),
        surface: v('bg-surface'),
        subtle: v('bg-subtle'),
        line: v('border-soft'),
        ink: v('text-primary'),
        mute: v('text-secondary'),
        primary: { bg: v('accent-primary-bg'), text: v('accent-primary-text'), solid: v('accent-primary-solid') },
        vip: { bg: v('accent-vip-bg'), text: v('accent-vip-text') },
        warn: { bg: v('accent-warning-bg'), text: v('accent-warning-text') },
      },
      fontFamily: {
        display: ['"Fraunces Variable"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans Variable"', 'system-ui', 'sans-serif'],
      },
      boxShadow: { soft: '0 1px 2px rgb(60 40 30 / 0.05), 0 4px 14px rgb(60 40 30 / 0.05)' },
    },
  },
  plugins: [],
}
