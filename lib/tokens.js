/**
 * Design Tokens - single source of truth for the app's visual language.
 *
 * Plain CommonJS so tailwind.config.js can require() it at build time;
 * component code imports the typed re-exports from lib/design-tokens.ts.
 *
 * Language (Dec 2026, the quiet black-and-white look): a warm eggshell
 * "paper" page, cream cards, near-black "ink" text and main buttons, one
 * warm hairline for edges and a lighter one for dividers inside a card.
 * Black means done or on track; a muted ochre (warn) means "needs a look";
 * a muted red (danger) means over target or an error. There is no green,
 * except the admin grid's faint adherence pills (`adherence`, below) and the
 * food heat maps on Progress (`heat`, below), which the owner asked for in
 * the grid's green, yellow and orange.
 */

const colors = {
  paper: {
    DEFAULT: '#F5F3EE', // page background (eggshell)
    raised: '#FFFDF9', // cards, sheets, menus (cream)
    inset: '#EFEDE6', // wells, segmented-control tracks, secondary fills
    deep: '#E7E4DB', // pressed states, ring and progress tracks
  },
  line: {
    DEFAULT: '#E3DFD5', // hairline edges: cards, inputs, chips
    divider: '#ECE8E0', // dividers between rows inside one card
    strong: '#CFCAC0', // emphasized borders, empty tick boxes, handles
  },
  ink: {
    DEFAULT: '#141414', // titles, body, primary buttons
    soft: '#4B4945', // secondary actions, quieter body
    muted: '#6E6A62', // secondary text, labels (4.85:1 on paper, 5.28:1 on cream)
    faint: '#B9B5AC', // decoration only: icons, separators. Never text to read.
  },
  // Green left the app: the old accent scale now resolves to ink and greys,
  // so every "done" or "on target" use turns black in one step. New code
  // should use ink and paper directly.
  accent: {
    50: '#EFEDE6',
    100: '#E7E4DB',
    500: '#141414',
    600: '#141414',
    700: '#141414',
  },
  // Status. DEFAULT is for graphics (rings, dots, outlines); warn's DEFAULT
  // is too light for small text on cream, so text uses warn.text.
  warn: { DEFAULT: '#B7791F', soft: '#F5EAD0', text: '#8A5A12' }, // close, needs a look
  alert: { DEFAULT: '#C2552B', soft: '#F6E0D4' }, // further off
  danger: { DEFAULT: '#B3261E', soft: '#F4DAD6' }, // over target, errors, delete
  // Admin grid only: the faint calorie and protein adherence pills. Kept
  // apart from the status scale so the black-and-white remap never greys
  // them. Each text colour passes 4.5:1 on its own background.
  adherence: {
    good: { DEFAULT: '#E2EFE6', text: '#2F6B4F' },
    warn: { DEFAULT: '#F5EAD0', text: '#7A5310' },
    alert: { DEFAULT: '#F6E0D4', text: '#8F3D1D' },
    danger: { DEFAULT: '#F4DAD6', text: '#9A2820' },
    none: { DEFAULT: '#EFEDE6', text: '#6E6A62' },
  },
  // The small food heat maps on Progress (calories, protein): one square a
  // day. Stronger than the pills, because a 15px square has no number in it.
  // Picked so every pair stays apart for red-green colour-blind readers too
  // (OKLab distance 11 or more); the counts beside each map carry the words.
  heat: {
    good: '#5BAE85', // on target
    warn: '#E5BA4C', // close
    alert: '#C2552B', // off
    danger: '#7F1D17', // missed
  },
};

const radii = {
  card: '16px',
  ctrl: '12px', // inputs, small wells (buttons are pills)
};

// Cards are flat (a hairline edge, no shadow). Only things that float above
// the page (sheets, menus, dialogs, toasts) keep the soft overlay shadow.
const shadows = {
  card: 'none',
  overlay: '0 2px 8px rgba(31, 28, 24, 0.08), 0 20px 48px -12px rgba(31, 28, 24, 0.22)',
};

const fonts = {
  sans: [
    'Inter',
    '-apple-system',
    'BlinkMacSystemFont',
    'Segoe UI',
    'Roboto',
    'sans-serif',
  ],
};

module.exports = { colors, radii, shadows, fonts };
