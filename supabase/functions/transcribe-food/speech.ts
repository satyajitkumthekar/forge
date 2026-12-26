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

export const NOTHING_HEARD = 'No words were heard. Tap the mic and try again.';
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

/** Rewrites Hindi letters in English ones: the small model the food analyser checks brands with */
export const LETTERS_MODEL = 'gpt-6-luna';

export const LETTERS_PROMPT =
  'You are given a food diary note that was spoken in Hindi, or in Hindi and English mixed. ' +
  'Write the same note in English letters, the way people in India type Hindi on a phone. ' +
  'Keep every word, in the same order. Do not translate Hindi words, and do not add, explain or answer anything. ' +
  'Words that are English get their English spelling: teaspoon, with, sugar. Write amounts as digits. ' +
  'Example: "2 roti, 1 katori rajma aur thoda dahi". Reply with the note only.';

/** The speech model writes spoken Hindi in Hindi letters, whatever it is told */
export const inHindiLetters = (text: string): boolean => /[\u0900-\u097F]/.test(text);

/** The request body for POST https://api.openai.com/v1/responses */
export const lettersRequest = (text: string) => ({
  model: LETTERS_MODEL,
  instructions: LETTERS_PROMPT,
  input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
  // No thinking: they are waiting for their words
  reasoning: { effort: 'none' },
  max_output_tokens: 2000,
  store: false,
});

/** The rewritten note; null when it is not one, and the note stays as it was heard */
export const readLetters = (reply: unknown, heard: string): string | null => {
  const output = (reply as { output?: unknown } | null)?.output;
  if (!Array.isArray(output)) return null;
  const text = output
    .flatMap((item) => (item?.type === 'message' && Array.isArray(item.content) ? item.content : []))
    .map((part) => (part?.type === 'output_text' && typeof part.text === 'string' ? part.text : ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  // Much longer than what was said is an answer, not the note
  return text && !inHindiLetters(text) && text.length <= heard.length * 3 + 40 ? text : null;
};

/** The words, on one line; empty when nothing was said */
export const readWords = (reply: unknown): string => {
  const text = (reply as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 2000) : '';
};
