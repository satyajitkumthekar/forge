/**
 * write-targets - drafts a client's workout targets with Claude for the
 * coach's "Reset targets" button. Nothing is saved here: the drafts go back
 * to the coach's screen, and only their Save puts them in the program.
 *
 * Staff-only (admin or coach). The app sends exercise names, plans and the
 * numbers lifted; no names, emails or ids of people are sent or read.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';
import { TARGET_PROMPT } from './prompt.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

/** Most exercises in one press, and the longest request body accepted */
const MAX_EXERCISES = 40;
const MAX_BYTES = 60_000;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['targets'],
  properties: {
    targets: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['exercise_id', 'target'],
        properties: {
          exercise_id: { type: 'string' },
          target: { type: 'string' },
        },
      },
    },
  },
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: req.headers.get('Authorization')! } } }
    );

    const {
      data: { user },
    } = await supabaseClient.auth.getUser();
    if (!user) return jsonResponse({ error: 'Not authenticated' }, 401);

    const { data: isStaff, error: staffError } = await supabaseClient.rpc('is_staff');
    if (staffError || !isStaff) return jsonResponse({ error: 'Not authorized' }, 403);

    const raw = await req.text();
    if (raw.length > MAX_BYTES) return jsonResponse({ error: 'Too much to write at once' }, 413);
    const { unit, today, exercises } = JSON.parse(raw);
    if (!Array.isArray(exercises) || exercises.length === 0 || exercises.length > MAX_EXERCISES) {
      return jsonResponse({ error: 'No exercises to write targets for' }, 400);
    }

    const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
    if (!apiKey) {
      return jsonResponse({ error: 'Anthropic API key not configured — set the ANTHROPIC_API_KEY secret' }, 500);
    }

    const stream = new Anthropic({ apiKey }).messages.stream({
      model: 'claude-opus-4-8',
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: TARGET_PROMPT,
      messages: [{ role: 'user', content: JSON.stringify({ unit, today, exercises }) }],
    });
    const message = await stream.finalMessage();

    if (message.stop_reason !== 'end_turn') {
      console.error('[write-targets] Stopped early:', message.stop_reason);
      return jsonResponse({ error: 'The targets came back unfinished. Try again.' }, 502);
    }
    const textBlock = message.content.find((block) => block.type === 'text');
    if (!textBlock || !('text' in textBlock)) {
      return jsonResponse({ error: 'Claude returned no targets. Try again.' }, 502);
    }

    // Only the exercises that were asked about, each once, with words in it
    const asked = new Set(exercises.map((e: { exercise_id?: string }) => e.exercise_id));
    const { targets } = JSON.parse(textBlock.text) as { targets: { exercise_id: string; target: string }[] };
    const out: { exercise_id: string; target: string }[] = [];
    for (const t of targets) {
      const text = t.target.trim();
      if (text && asked.delete(t.exercise_id)) out.push({ exercise_id: t.exercise_id, target: text });
    }
    return jsonResponse({ targets: out });
  } catch (error) {
    console.error('[write-targets] Error:', error);
    const message =
      error instanceof Anthropic.APIError
        ? `Claude API error (${error.status}): ${error.message}`
        : error instanceof Error
          ? error.message
          : 'Writing targets failed';
    return jsonResponse({ error: message }, 500);
  }
});
