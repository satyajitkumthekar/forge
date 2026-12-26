/**
 * A voice note in the food box: one tap starts it, one tap on the tick ends
 * it, and what was said is written down. The cross drops it at any moment.
 *
 * Fails where the user can see it: nothing is retried or kept for later.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { startRecording, type Recording } from '@/lib/voice-recorder';
import { tick } from '@/lib/swipe-engine';
import { LONGEST_NOTE_MS, SHORTEST_NOTE_MS, micProblem } from '@/utils/voice';

/** Opening: tapped, and the mic is being switched on. Listening: it is on. */
export type VoiceStage = 'idle' | 'opening' | 'listening' | 'writing';

interface VoiceNoteOptions {
  /** Called on the first tap, to wake the server while they talk */
  warm: () => void;
  /** Turns the sound into words */
  write: (note: Blob) => Promise<string>;
  onWords: (words: string) => void;
  /** What went wrong, or nothing once they try again */
  onProblem: (message: string) => void;
}

export function useVoiceNote(options: VoiceNoteOptions) {
  const [stage, setStageShown] = useState<VoiceStage>('idle');
  const latest = useRef(options);
  latest.current = options;

  const at = useRef<VoiceStage>('idle');
  const recording = useRef<Recording | null>(null);
  /** Counts the notes: an answer that comes back for an older one is ignored */
  const current = useRef(0);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setStage = useCallback((next: VoiceStage) => {
    at.current = next;
    setStageShown(next);
  }, []);

  /** Takes the running note away, so it can only end once */
  const take = useCallback(() => {
    clearTimeout(limit.current);
    const note = recording.current;
    recording.current = null;
    return note;
  }, []);

  const cancel = useCallback(() => {
    if (at.current === 'idle') return;
    current.current += 1;
    take()?.cancel();
    setStage('idle');
  }, [setStage, take]);

  const finish = useCallback(async () => {
    if (at.current !== 'listening') return;
    const note = take();
    if (!note) return;
    if (performance.now() - note.startedAt < SHORTEST_NOTE_MS) {
      note.cancel();
      setStage('idle');
      return;
    }
    setStage('writing');
    const mine = current.current;
    try {
      const words = await latest.current.write(await note.stop());
      if (mine === current.current) latest.current.onWords(words);
    } catch (err) {
      if (mine === current.current) {
        latest.current.onProblem(err instanceof Error ? err.message : 'Could not write that down. Please try again.');
      }
    } finally {
      if (mine === current.current) setStage('idle');
    }
  }, [setStage, take]);

  const start = useCallback(async () => {
    if (at.current !== 'idle') return;
    const mine = ++current.current;
    // Shown on the tap itself, before the phone has done anything
    setStage('opening');
    // Trying again: what went wrong last time is no longer news
    latest.current.onProblem('');
    latest.current.warm();
    try {
      const note = await startRecording();
      // Cancelled meanwhile, or they left the app
      if (mine !== current.current || document.hidden) {
        note.cancel();
        if (mine === current.current) setStage('idle');
        return;
      }
      recording.current = note;
      setStage('listening');
      tick();
      limit.current = setTimeout(finish, LONGEST_NOTE_MS);
      // The phone can end it too, when a call comes in: write down what there is
      note.ended.then(() => {
        if (recording.current === note) finish();
      });
    } catch (err) {
      if (mine !== current.current) return;
      setStage('idle');
      latest.current.onProblem(micProblem((err as Error)?.name));
    }
  }, [finish, setStage]);

  // Leaving the app ends the note, as the tick does; leaving the page drops it
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) finish();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [finish]);
  useEffect(() => cancel, [cancel]);

  return { stage, recording, start, finish, cancel };
}
