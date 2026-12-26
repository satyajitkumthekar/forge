/**
 * Hold to talk: the mic listens while it is held, and what was said is
 * written down once it is let go. Sliding left first drops the note. A
 * finger, a mouse, or the space bar can hold it.
 *
 * Fails where the user can see it: nothing is retried or kept for later.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { micAllowed, startRecording, type Recording } from '@/lib/voice-recorder';
import { tick } from '@/lib/swipe-engine';
import { HOLD_HINT, LONGEST_NOTE_MS, SHORTEST_NOTE_MS, micProblem, wantsCancel } from '@/utils/voice';

/** Opening: held, and the mic is being switched on */
export type VoiceStage = 'idle' | 'opening' | 'listening' | 'writing';

/**
 * The phone's own question about the mic takes the finger off the button
 * without always saying so. If opening took this long the first time, and
 * the mic was not allowed already, that question was probably asked, and
 * nobody may be holding any more. A phone can also just be slow to open it.
 */
const ASKED_MS = 900;

interface HoldToTalkOptions {
  /** Turns the sound into words */
  write: (note: Blob) => Promise<string>;
  onWords: (words: string) => void;
  /** What went wrong, or nothing once they try again */
  onProblem: (message: string) => void;
  onHint: (message: string) => void;
}

export function useHoldToTalk(options: HoldToTalkOptions) {
  const [stage, setStageShown] = useState<VoiceStage>('idle');
  const [cancelling, setCancelling] = useState(false);
  const latest = useRef(options);
  latest.current = options;

  const at = useRef<VoiceStage>('idle');
  const recording = useRef<Recording | null>(null);
  const press = useRef(0);
  const held = useRef(false);
  const fromX = useRef(0);
  const dropping = useRef(false);
  const micWorked = useRef(false);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setStage = useCallback((next: VoiceStage) => {
    at.current = next;
    setStageShown(next);
  }, []);

  /** Takes the running note away from the button, so it can only end once */
  const take = useCallback(() => {
    clearTimeout(limit.current);
    const note = recording.current;
    recording.current = null;
    dropping.current = false;
    setCancelling(false);
    return note;
  }, []);

  const cancel = useCallback(() => {
    held.current = false;
    if (at.current === 'writing') return;
    press.current += 1;
    take()?.cancel();
    setStage('idle');
  }, [setStage, take]);

  const finish = useCallback(async () => {
    held.current = false;
    if (at.current === 'opening') {
      setStage('idle');
      return;
    }
    if (at.current !== 'listening') return;
    if (dropping.current) {
      cancel();
      return;
    }
    const note = take();
    if (!note) return;
    if (performance.now() - note.startedAt < SHORTEST_NOTE_MS) {
      note.cancel();
      setStage('idle');
      latest.current.onHint(HOLD_HINT);
      return;
    }
    setStage('writing');
    const mine = press.current;
    try {
      const words = await latest.current.write(await note.stop());
      if (mine === press.current) latest.current.onWords(words);
    } catch (err) {
      if (mine === press.current) {
        latest.current.onProblem(err instanceof Error ? err.message : 'Could not write that down. Please try again.');
      }
    } finally {
      if (mine === press.current) setStage('idle');
    }
  }, [cancel, setStage, take]);

  const start = useCallback(
    async (x: number) => {
      // Already listening with nobody holding: this press, let go, ends it
      if (at.current !== 'idle') return;
      const mine = ++press.current;
      held.current = true;
      fromX.current = x;
      setStage('opening');
      // Trying again: what went wrong last time is no longer news
      latest.current.onProblem('');
      const pressedAt = performance.now();
      try {
        const allowed = micAllowed();
        const note = await startRecording();
        const slow = !micWorked.current && performance.now() - pressedAt > ASKED_MS;
        const asked = slow && !(await allowed);
        micWorked.current = true;
        // Another press took over, or the page went away
        if (mine !== press.current) {
          note.cancel();
          return;
        }
        if (!held.current || asked) {
          note.cancel();
          held.current = false;
          setStage('idle');
          latest.current.onHint(HOLD_HINT);
          return;
        }
        recording.current = note;
        setStage('listening');
        tick();
        limit.current = setTimeout(finish, LONGEST_NOTE_MS);
      } catch (err) {
        if (mine !== press.current) return;
        held.current = false;
        setStage('idle');
        latest.current.onProblem(micProblem((err as Error)?.name));
      }
    },
    [finish, setStage]
  );

  const slide = useCallback((x: number) => {
    if (at.current !== 'listening' || !held.current) return;
    const drop = wantsCancel(x - fromX.current);
    if (drop === dropping.current) return;
    dropping.current = drop;
    setCancelling(drop);
  }, []);

  // Leaving the app ends the note, as letting go does; leaving the page drops it
  useEffect(() => {
    const onHide = () => {
      if (document.hidden) finish();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [finish]);
  useEffect(() => cancel, [cancel]);

  return { stage, cancelling, recording, start, slide, finish, cancel };
}
