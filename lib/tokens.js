/**
 * Design Tokens - single source of truth for the app's visual language.
 *
 * Plain CommonJS so tailwind.config.js can require() it at build time;
 * component code imports the typed re-exports from lib/design-tokens.ts.
 *
 * Language (Dec 2026, the Warm Paper look): a warm off-white "paper" page,
 * white cards with one hairline edge, soft black "ink" for text and the main
 * button, and one accent, a clay orange, for the send button, thin progress
 * bars and the target line. Titles and the big numbers are set in a serif
 * (Source Serif 4); everything else is Inter.
 *
 * Ink means done or on track; a muted ochre (warn) means "needs a look"; a
 * muted red (danger) means over target or an error. There is no green,
 * except the admin grid's faint adherence pills (`adherence`, below) and the
 * food heat maps on Progress (`heat`, below), which the owner asked for in
 * the grid's green, yellow and orange.
 *
 * Tailwind classes do not carry these hex values directly: tailwind.config.js
 * turns every colour here into a CSS variable (--c-paper, --c-ink-muted, ...)
 * so a second set (`darkColors`, below) can swap in for dark mode. Use the
 * classes wherever you can. Code that must have a raw value (the
 * navigation library's options) asks useThemeColors() in lib/theme.ts, never
 * `colors` directly, or it will stay light in dark mode.
 */

const colors = {
  paper: {
    DEFAULT: '#FAF9F5', // page background (warm off-white)
    raised: '#FFFFFF', // cards, sheets, menus
    inset: '#F0EEE6', // wells, segmented-control tracks, number boxes
    deep: '#E8E6DC', // pressed states, progress tracks
  },
  line: {
    DEFAULT: '#E8E6DC', // hairline edges: cards, inputs, chips
    divider: '#F0EEE6', // dividers between rows inside one card
    strong: '#D3D0C5', // emphasized borders, empty tick boxes, handles
  },
  ink: {
    DEFAULT: '#1F1E1D', // titles, body, the main button
    soft: '#3D3D3A', // secondary actions, quieter body
    muted: '#73726C', // secondary text, labels (4.6:1 on paper, 4.8:1 on white)
    faint: '#B8B5AD', // decoration only: icons, separators. Never text to read.
    on: '#FAF9F5', // text and icons on an ink fill
  },
  // The shade behind sheets, dialogs and full-screen photos. Its own colour
  // because ink turns pale in dark mode and a shade must stay dark.
  scrim: '#1F1E1D',
  // The one accent. DEFAULT is for fills and graphics (the send button, thin
  // progress bars); `text` is the darker cut that passes 4.5:1 as small text
  // on paper and white (the target line).
  clay: { DEFAULT: '#C6613F', text: '#B4532F' },
  // Green left the app: the old accent scale now resolves to ink and greys,
  // so every "done" or "on target" use turns black in one step. New code
  // should use ink and paper directly.
  accent: {
    50: '#F0EEE6',
    100: '#E8E6DC',
    500: '#1F1E1D',
    600: '#1F1E1D',
    700: '#1F1E1D',
  },
  // Status. DEFAULT is for graphics (bars, dots, outlines); warn's DEFAULT
  // is too light for small text on white, so text uses warn.text.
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
    none: { DEFAULT: '#F0EEE6', text: '#73726C' },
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

// The dark set, same shape as `colors`. It applies while the html tag carries
// data-theme="dark" (the Dark mode switch in Settings, lib/theme.ts). The
// soft fills are the mood board's see-through tints, worked out on the dark
// card colour.
const darkColors = {
  paper: { DEFAULT: '#262624', raised: '#30302E', inset: '#1F1E1D', deep: '#3F3E3A' },
  line: { DEFAULT: '#3D3C38', divider: '#383734', strong: '#55534D' },
  ink: { DEFAULT: '#F3F1EA', soft: '#D6D3CA', muted: '#A8A59C', faint: '#6E6C65', on: '#1F1E1D' },
  scrim: '#0C0C0B',
  clay: { DEFAULT: '#D97757', text: '#E69478' },
  accent: { 50: '#1F1E1D', 100: '#3F3E3A', 500: '#F3F1EA', 600: '#F3F1EA', 700: '#F3F1EA' },
  warn: { DEFAULT: '#D6AA48', soft: '#4E4633', text: '#E6C572' },
  alert: { DEFAULT: '#DE8A4E', soft: '#554037' },
  danger: { DEFAULT: '#F0706C', soft: '#573935' },
  adherence: {
    good: { DEFAULT: '#37473D', text: '#93D6B2' },
    warn: { DEFAULT: '#4E4633', text: '#E6C572' },
    alert: { DEFAULT: '#573F2F', text: '#F2AE83' },
    danger: { DEFAULT: '#5C3634', text: '#F59D97' },
    none: { DEFAULT: '#3F3E3A', text: '#A8A59C' },
  },
  heat: { good: '#5BAE85', warn: '#E5BA4C', alert: '#D97757', danger: '#B4453C' },
};

const radii = {
  card: '14px',
  btn: '12px', // buttons
  ctrl: '10px', // inputs, number boxes, small wells, segmented tracks
  pill: '7px', // small filled labels and filter chips (a day's numbers in the Admin grid)
};

// Cards are flat (a hairline edge, no shadow). Only things that float above
// the page (sheets, menus, dialogs, toasts) keep the soft overlay shadow,
// and the typing bar at the foot of the diary a lighter one of its own.
const shadows = {
  card: 'none',
  overlay: '0 2px 8px rgba(31, 30, 29, 0.08), 0 20px 48px -12px rgba(31, 30, 29, 0.22)',
  composer: '0 4px 16px -6px rgba(31, 30, 29, 0.12)',
};

// On a dark page a soft shadow can't be seen, so what floats also gets a
// faint light edge.
const darkShadows = {
  card: 'none',
  overlay: '0 0 0 1px rgba(243, 241, 234, 0.08), 0 20px 48px -12px rgba(0, 0, 0, 0.6)',
  composer: '0 4px 16px -6px rgba(0, 0, 0, 0.4)',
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
  // Titles and the big numbers only
  // (the first name is quoted for the stylesheet: it ends in a number)
  serif: [
    '"Source Serif 4"',
    '"Iowan Old Style"',
    '"Palatino Linotype"',
    'Palatino',
    'Georgia',
    'serif',
  ],
};

module.exports = { colors, darkColors, radii, shadows, darkShadows, fonts };
