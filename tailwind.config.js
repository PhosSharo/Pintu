/** Semua warna dipetakan ke variabel CSS di src/index.css — ubah palet di sana. */
const v = (name) => `var(--${name})`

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
