/**
 * What is sent to OpenAI to write down a voice note, and how its reply is
 * read. No keys and no network in here, so it can be tested on its own.
 */

export const MODEL = 'gpt-transcribe';

/** A minute of speech is about 350 KB from Chrome and 1.2 MB from an iPhone; this leaves room above both */
export const MAX_NOTE_BYTES = 4_000_000;
/** Under this there is no sound in the file */
export const MIN_NOTE_BYTES = 200;
/** Voice notes per person in 24 hours. Apart from the daily food count. */
export const NOTES_PER_DAY = 100;

export const NOTHING_HEARD = 'No words were heard. Hold the mic and try again.';
export const TRY_AGAIN = 'Could not write that down just now. Please try again.';
export const TOO_MANY = 'That is a lot of voice notes for one day. Please type this one.';

export const PROMPT =
  'A client of a fitness coach says what they ate or drank, for their food diary. ' +
  'They speak English, often Indian English, with the names of Indian dishes and brands, and sometimes Hindi mixed in. ' +
  'Write everything in English letters, dish names included, and write amounts as digits: 2 rotis, 150 g chicken, 1 tbsp ghee.';

/** Words that are easily misheard. Hints only: they are not put in unless said. */
export const KEYWORDS = [
  'roti', 'chapati', 'paratha', 'dal', 'sabzi', 'paneer', 'dahi', 'raita', 'chaas', 'idli', 'dosa', 'sambar', 'poha',
  'upma', 'rajma', 'chole', 'chana', 'biryani', 'pulao', 'khichdi', 'besan chilla', 'moong', 'ghee', 'katori', 'bhindi',
  'palak', 'aloo', 'gobi', 'keema', 'tikka', 'makhana', 'sattu', 'whey', 'grams', 'tablespoon', 'teaspoon',
];

const KINDS = ['webm', 'ogg', 'wav', 'mp4'];

/** The file's ending says what kind of sound it is; null when it is none we take */
export const noteKind = (name: string): string | null => {
  const ending = name.split('.').pop()?.toLowerCase() ?? '';
  return KINDS.includes(ending) ? ending : null;
};

export const speechForm = (note: Blob, kind: string): FormData => {
  const form = new FormData();
  form.append('file', note, `note.${kind}`);
  form.append('model', MODEL);
  form.append('prompt', PROMPT);
  for (const word of KEYWORDS) form.append('keywords[]', word);
  for (const language of ['en', 'hi']) form.append('languages[]', language);
  return form;
};

/** The words, on one line; empty when nothing was said */
export const readWords = (reply: unknown): string => {
  const text = (reply as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 2000) : '';
};
