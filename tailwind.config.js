const plugin = require('tailwindcss/plugin');
const { colors, darkColors, radii, shadows, fonts } = require('./lib/tokens');

// Every colour in lib/tokens.js becomes a CSS variable, and the Tailwind
// class points at the variable: bg-paper-raised reads --c-paper-raised.
// The light values sit on :root; the dark set swaps in when the html tag
// carries data-theme="dark" (nothing sets that yet, see lib/tokens.js). A
// variable holds the three channels ("250 249 245") so opacity classes like
// bg-ink/40 work.
const channels = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};
const varName = (path) => `--c-${path.join('-')}`;
const eachColor = (tree, visit, path = []) => {
  for (const [key, value] of Object.entries(tree)) {
    const next = key === 'DEFAULT' ? path : [...path, key];
    if (typeof value === 'string') visit(next, value);
    else eachColor(value, visit, next);
  }
};
const asVariables = (tree) => {
  const out = {};
  eachColor(tree, (path, hex) => {
    out[varName(path)] = channels(hex);
  });
  return out;
};
const asClasses = (tree, path = []) =>
  Object.fromEntries(
    Object.entries(tree).map(([key, value]) => {
      const next = key === 'DEFAULT' ? path : [...path, key];
      return [key, typeof value === 'string' ? `rgb(var(${varName(next)}) / <alpha-value>)` : asClasses(value, next)];
    })
  );

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {
      colors: asClasses(colors),
      fontFamily: {
        sans: fonts.sans,
        serif: fonts.serif,
      },
      borderRadius: {
        card: radii.card,
        btn: radii.btn,
        ctrl: radii.ctrl,
        pill: radii.pill,
      },
      boxShadow: {
        card: shadows.card,
        overlay: shadows.overlay,
        composer: shadows.composer,
      },
      keyframes: {
        'toast-in': {
          '0%': { opacity: '0', transform: 'translateY(-8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'entry-in': {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'sheet-up': {
          '0%': { opacity: '0', transform: 'translateY(24px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'toast-in': 'toast-in 200ms ease-out',
        'fade-in': 'fade-in 200ms ease-out',
        'entry-in': 'entry-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'sheet-up': 'sheet-up 250ms cubic-bezier(0.22, 1, 0.36, 1) both',
      },
      transitionTimingFunction: {
        spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      addBase({ ':root': asVariables(colors), ':root[data-theme="dark"]': asVariables(darkColors) });
    }),
  ],
}
