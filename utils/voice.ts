/**
 * Voice notes: the small rules behind holding the mic in the food box.
 * No browser and no React in here, so they can be tested on their own.
 */

/** A note stops by itself after this long, finger or no finger */
export const LONGEST_NOTE_MS = 60_000;
/** Shorter than this was a tap, not someone talking */
export const SHORTEST_NOTE_MS = 500;
/** Slide this far to the left and letting go drops the note */
export const CANCEL_SLIDE = 80;

export const HOLD_HINT = 'Hold the mic while you talk, then let go.';

/** What phones and browsers record in, best first. iPhones record mp4. */
const KINDS = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];

/** The first kind this browser can record; undefined leaves it to the browser */
export const recordingKind = (canRecord: (kind: string) => boolean): string | undefined => KINDS.find(canRecord);

/** The name a note is sent under: its ending says what kind of sound it is */
export const noteFileName = (type: string): string => {
  const kind = type.split(';')[0].trim().toLowerCase();
  if (kind === 'audio/webm' || kind === 'video/webm') return 'note.webm';
  if (kind === 'audio/ogg') return 'note.ogg';
  if (kind === 'audio/wav' || kind === 'audio/x-wav') return 'note.wav';
  return 'note.mp4';
};

export const wantsCancel = (slid: number): boolean => slid <= -CANCEL_SLIDE;

/** 0:06 */
export const noteClock = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/**
 * What was said goes after what is already in the box, on the same line.
 * The full stop a sentence ends in is left off, so more can follow it.
 */
export const addSpoken = (typed: string, said: string): string => {
  const words = said.replace(/\s+/g, ' ').trim().replace(/([^.])\.$/, '$1');
  const before = typed.trim();
  if (!words) return typed;
  if (!before) return words;
  return /[.,;:!?…]$/.test(before) ? `${before} ${words}` : `${before}, ${words}`;
};

/** How loud a moment was, 0 to 1, from the raw sound (bytes around 128) */
export const loudness = (sound: ArrayLike<number>): number => {
  if (!sound.length) return 0;
  let sum = 0;
  for (let i = 0; i < sound.length; i++) sum += ((sound[i] - 128) / 128) ** 2;
  // Talking is quiet next to the loudest a phone can record
  return Math.min(1, Math.sqrt(sum / sound.length) * 4.5);
};

/** What to say when the mic could not be opened */
export const micProblem = (name: string | undefined): string => {
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'The mic is turned off for this app. Allow it in your phone or browser settings, then try again.';
  }
  if (name === 'NotFoundError') return 'No mic was found on this device.';
  if (name === 'NotSupportedError') return 'This browser cannot record. Open the app in Safari or Chrome.';
  return 'The mic could not be opened. Please try again.';
};
