/**
 * Records one voice note. The mic is on only between startRecording and
 * stop or cancel; the sound stays in memory and is never saved.
 */

import { loudness } from '@/utils/voice';

export interface Recording {
  startedAt: number;
  /** How loud it is right now, 0 to 1; null when the browser won't say */
  level: () => number | null;
  /** Ends the note and gives back the sound */
  stop: () => Promise<Blob>;
  /** Ends the note and throws the sound away */
  cancel: () => void;
  /** Settles when the recording is over, whoever ended it */
  ended: Promise<void>;
}

const named = (name: string) => Object.assign(new Error(name), { name });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Speech needs little. Chrome keeps to this; iPhones take more, about 1.2 MB for a full minute */
const BITS_PER_SECOND = 48_000;
/** People tap the tick on their last word, so it listens this much longer */
const TAIL_MS = 400;
/** The mic can say it is on before any sound comes through. Waits for that, but no longer than this. */
const FIRST_SOUND_MS = 600;

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw named('NotSupportedError');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

  let context: AudioContext | null = null;
  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
    context?.close().catch(() => {});
    context = null;
  };

  try {
    // Listens alongside, only to draw the moving bars. Set up before the
    // recording starts, so it cannot disturb the first words.
    let meter: AnalyserNode | null = null;
    try {
      context = new AudioContext();
      meter = context.createAnalyser();
      meter.fftSize = 512;
      context.createMediaStreamSource(stream).connect(meter);
      context.resume().catch(() => {});
    } catch {
      meter = null;
    }

    // Each browser records in its own kind of sound: iPhones mp4, Chrome webm
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: BITS_PER_SECOND });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    // The browser can end it too: the mic was unplugged, or a call came in
    const ended = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => resolve();
    });
    const running = () => recorder.state !== 'inactive';
    recorder.start();
    const startedAt = performance.now();

    // It is recording already, so nothing said during this wait is lost
    const first = new Float32Array(512);
    while (meter && performance.now() - startedAt < FIRST_SOUND_MS) {
      // A meter that will not run says nothing about the mic
      if (context?.state !== 'running' && performance.now() - startedAt > 250) break;
      meter.getFloatTimeDomainData(first);
      if (first.some((sample) => sample !== 0)) break;
      await pause(20);
    }

    const sound = new Uint8Array(512);
    return {
      startedAt,
      ended,
      level: () => {
        if (!meter || context?.state !== 'running') return null;
        meter.getByteTimeDomainData(sound);
        return loudness(sound);
      },
      stop: async () => {
        if (running()) {
          // Not when they have left the app: the mic goes off at once
          if (!document.hidden) await Promise.race([pause(TAIL_MS), ended]);
          if (running()) recorder.stop();
        }
        await ended;
        release();
        return new Blob(parts, { type: recorder.mimeType || 'audio/mp4' });
      },
      cancel: () => {
        if (running()) recorder.stop();
        release();
      },
    };
  } catch (err) {
    release();
    throw err;
  }
}
