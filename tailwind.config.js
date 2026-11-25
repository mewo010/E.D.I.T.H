/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: '#030914',
        abyss: '#071525',
        panel: '#091B2C',
        cyan: { DEFAULT: '#00C8FF', dim: '#0891b2' },
        blue: { DEFAULT: '#087BFF' },
        ink: '#E8F7FF',
        muted: '#91AFC4',
        pos: '#22D98A',
        warn: '#FFB84D',
        neg: '#FF5364',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        tech: ['"Space Grotesk"', 'Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        glow: '0 0 24px -6px rgba(0,200,255,0.45)',
        'glow-lg': '0 0 60px -12px rgba(0,200,255,0.35)',
        inset: 'inset 0 1px 0 0 rgba(232,247,255,0.04)',
      },
      backgroundImage: {
        grid: 'linear-gradient(rgba(0,200,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(0,200,255,0.045) 1px, transparent 1px)',
        'radial-hud': 'radial-gradient(ellipse at 50% 0%, rgba(8,123,255,0.16), transparent 60%)',
      },
      animation: {
        'spin-slow': 'spin 18s linear infinite',
        'spin-rev': 'spin-reverse 26s linear infinite',
        scan: 'scan 6s linear infinite',
        float: 'float 9s ease-in-out infinite',
        pulseglow: 'pulseglow 3.2s ease-in-out infinite',
      },
      keyframes: {
        'spin-reverse': {
          from: { transform: 'rotate(360deg)' },
          to: { transform: 'rotate(0deg)' },
        },
        scan: {
          '0%': { transform: 'translateY(-100%)' },
          '100%': { transform: 'translateY(100%)' },
        },
        float: {
          '0%,100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-8px)' },
        },
        pulseglow: {
          '0%,100%': { opacity: '0.55' },
          '50%': { opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
