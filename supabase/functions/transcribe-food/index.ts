/**
 * Supabase Edge Function: Transcribe Food
 *
 * A voice note in, its words out. The words go into the food box on the
 * client's screen, where they check them and send them like typed ones; the
 * food itself is worked out by analyze-food-v2, as always.
 *
 * SECURITY: same sign-in check as the food analyser. A voice note does not
 * use up the daily food count; it has a daily cap of its own, counted from
 * the usage log. The sound is passed on to OpenAI and not kept, and neither
 * it nor the words are written to the logs.
 * A failed note fails in front of the client. Nothing is retried here.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  MAX_NOTE_BYTES,
  MIN_NOTE_BYTES,
  MODEL,
  NOTES_PER_DAY,
  NOTHING_HEARD,
  TOO_MANY,
  TRY_AGAIN,
  inHindiLetters,
  lettersRequest,
  noteKind,
  readLetters,
  readWords,
  speechForm,
} from './speech.ts';

const OPENAI_API_KEY = Deno.env.get('OPENAI_API_KEY');
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const ACTION = 'voice_note';
const TIMEOUT_MS = 30_000;
const LETTERS_TIMEOUT_MS = 6_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  // Asked once, not before every note
  'Access-Control-Max-Age': '86400',
};

const reply = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
  });

/** The note in English letters. If that fails they get it as it was heard, which the food analyser reads too. */
const inEnglishLetters = async (heard: string): Promise<string> => {
  try {
    const answer = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(lettersRequest(heard)),
      signal: AbortSignal.timeout(LETTERS_TIMEOUT_MS),
    });
    const written = answer.ok ? readLetters(await answer.json(), heard) : null;
    if (written) return written;
    console.error('Hindi letters were kept:', answer.status);
  } catch (error) {
    console.error('Hindi letters were kept:', (error as Error)?.name);
  }
  return heard;
};

/** Finishes after the reply has gone out, where the server allows that */
const afterReply = async (work: Promise<void>) => {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil: (work: Promise<void>) => void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(work);
  else await work;
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  // The app calls this when the mic is tapped, so the function is awake by
  // the time the note arrives. It reads nothing and does nothing.
  if (req.method === 'GET') return reply(200, { ready: true });

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return reply(401, { error: 'Unauthorized: Missing auth token' });

    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return reply(401, { error: 'Unauthorized: Invalid auth token' });

    if (Number(req.headers.get('content-length') ?? 0) > MAX_NOTE_BYTES) {
      return reply(413, { error: TRY_AGAIN });
    }

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const [{ count, error: countError }, form] = await Promise.all([
      admin
        .from('api_usage_log')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('action_type', ACTION)
        .gte('timestamp', new Date(Date.now() - DAY_MS).toISOString()),
      // Not a form: turned back below
      req.formData().catch(() => null),
    ]);
    if (countError) {
      console.error('Voice notes could not be counted:', countError.message);
      return reply(500, { error: TRY_AGAIN });
    }
    if ((count ?? 0) >= NOTES_PER_DAY) return reply(429, { error: TOO_MANY });

    const note = form?.get('note') ?? null;
    const kind = note instanceof File ? noteKind(note.name) : null;
    if (!(note instanceof File) || !kind || note.size > MAX_NOTE_BYTES) return reply(400, { error: TRY_AGAIN });
    if (note.size < MIN_NOTE_BYTES) return reply(422, { error: NOTHING_HEARD });

    // Recorded whether or not it worked, so the cap counts what was sent.
    // Recording never gets in the way of the reply.
    const record = async (problem: string | null) => {
      const { error } = await admin.rpc('log_api_usage', {
        user_uuid: user.id,
        action: ACTION,
        was_success: problem === null,
        error_msg: problem,
      });
      if (error) console.error('Usage log failed:', error.message);
    };

    const startedAt = Date.now();
    let answer: Response;
    try {
      answer = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: speechForm(note, kind),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      const why = (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'network';
      console.error('No answer from', MODEL, ':', why);
      await afterReply(record(`${MODEL}: ${why}`));
      return reply(504, { error: TRY_AGAIN });
    }
    if (!answer.ok) {
      console.error('No usable answer from', MODEL, ':', answer.status, (await answer.text()).slice(0, 300));
      await afterReply(record(`${MODEL}: ${answer.status}`));
      return reply(502, { error: TRY_AGAIN });
    }

    const heard = readWords(await answer.json().catch(() => null));
    const hindi = inHindiLetters(heard);
    const text = hindi ? await inEnglishLetters(heard) : heard;
    console.log(JSON.stringify({ voice_note: MODEL, ms: Date.now() - startedAt, bytes: note.size, kind, heard: text.length > 0, hindi }));
    await afterReply(record(text ? null : 'nothing heard'));
    return text ? reply(200, { text }) : reply(422, { error: NOTHING_HEARD });
  } catch (error) {
    console.error('Voice note error:', error);
    return reply(500, { error: TRY_AGAIN });
  }
});
