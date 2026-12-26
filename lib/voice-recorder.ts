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
}

const named = (name: string) => Object.assign(new Error(name), { name });

/** Speech needs little. Chrome keeps to this; iPhones take more, about 1.2 MB for a full minute */
const BITS_PER_SECOND = 48_000;

/** Whether the browser already says yes to the mic, so it has nothing to ask */
export async function micAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state === 'granted';
  } catch {
    return false;
  }
}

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
    recorder.start();

    // Listens alongside the recording, only to draw the moving bars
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
    const sound = new Uint8Array(512);

    return {
      startedAt: performance.now(),
      level: () => {
        if (!meter || context?.state !== 'running') return null;
        meter.getByteTimeDomainData(sound);
        return loudness(sound);
      },
      stop: async () => {
        if (recorder.state !== 'inactive') recorder.stop();
        await ended;
        release();
        return new Blob(parts, { type: recorder.mimeType || 'audio/mp4' });
      },
      cancel: () => {
        if (recorder.state !== 'inactive') recorder.stop();
        release();
      },
    };
  } catch (err) {
    release();
    throw err;
  }
}
