/**
 * Design Tokens - typed re-export of the canonical tokens.
 *
 * The values live in lib/tokens.js (plain CommonJS so tailwind.config.js can
 * require them at build time). Import `tokens` here when component code needs
 * raw values — chart props, SVG strokes, RN style objects. In className
 * strings, use the Tailwind classes (bg-paper, text-ink, border-line, ...).
 */

// eslint-disable-next-line @typescript-eslint/no-var-requires
const rawTokens = require('./tokens') as {
  colors: {
    paper: { DEFAULT: string; raised: string; inset: string; deep: string };
    line: { DEFAULT: string; divider: string; strong: string };
    ink: { DEFAULT: string; soft: string; muted: string; faint: string; on: string };
    clay: { DEFAULT: string; text: string };
    accent: { 50: string; 100: string; 500: string; 600: string; 700: string };
    warn: { DEFAULT: string; soft: string; text: string };
    alert: { DEFAULT: string; soft: string };
    danger: { DEFAULT: string; soft: string };
    adherence: Record<'good' | 'warn' | 'alert' | 'danger' | 'none', { DEFAULT: string; text: string }>;
  };
  radii: { card: string; btn: string; ctrl: string; pill: string };
  shadows: { card: string; overlay: string; composer: string };
};

export const tokens = rawTokens;
