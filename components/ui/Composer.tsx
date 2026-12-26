/**
 * Composer - the typing bar food is sent from: one white box that holds the
 * photo button, the text box (it grows up to five lines) and the round clay
 * send button. Track and the meal builder both end in one, so logging a food
 * and adding one to a saved meal work the same way.
 *
 * The box is the frame: the text box inside has no edge of its own, and the
 * frame's edge darkens while the cursor is in it.
 *
 * With `voice` there is a mic beside Send. Tapped, the box listens, with a
 * cross to drop it and a tick, where Send was, to end it. The words land in
 * the box to be checked and sent; they are never sent by themselves.
 */

import React, { useEffect, useRef } from 'react';
import GrowingTextBox from '@/components/ui/GrowingTextBox';
import { useVoiceNote, type VoiceStage } from '@/lib/use-voice-note';
import type { Recording } from '@/lib/voice-recorder';
import { addSpoken, noteClock } from '@/utils/voice';

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  placeholder: string;
  /** What the send button does, read out by screen readers: "Log", "Add" */
  sendLabel: string;
  /** Working on what was sent: the send button shows a spinner */
  busy: boolean;
  /** There is something to send: text or a photo */
  canSend: boolean;
  imageInputId: string;
  onImageChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Locks the photo button and the text box (the builder, while it works) */
  locked?: boolean;
  /** Lets the screen put the cursor in the box */
  inputRef?: React.Ref<HTMLTextAreaElement>;
  /** Shows the mic: turns a voice note into words */
  voice?: { warm: () => void; write: (note: Blob) => Promise<string>; onProblem: (message: string) => void };
}

const SPINNER = (
  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

const ICON = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  viewBox: '0 0 24 24',
  'aria-hidden': true,
} as const;

/** Send, and the tick that takes its place */
const ROUND =
  'flex-shrink-0 w-[38px] h-[38px] rounded-full bg-clay text-white flex items-center justify-center transition duration-150 ease-out hover:brightness-105 active:scale-[0.95]';

/**
 * Answers a tap as the finger lifts. An iPhone that is busy, or was tapped
 * just before, can leave out the click that should follow. Holding the click
 * back also leaves the cursor, and the phone's keyboard, where they are.
 * A mouse and the keyboard still click.
 */
const onTap = (act: (event: React.UIEvent) => void) => ({
  onTouchEnd: (event: React.TouchEvent<HTMLButtonElement>) => {
    const finger = event.changedTouches[0];
    const edge = event.currentTarget.getBoundingClientRect();
    const slidOff =
      finger.clientX < edge.left || finger.clientX > edge.right || finger.clientY < edge.top || finger.clientY > edge.bottom;
    if (slidOff || event.currentTarget.disabled) return;
    event.preventDefault();
    act(event);
  },
  onMouseDown: (event: React.MouseEvent) => event.preventDefault(),
  onClick: act,
});

const BARS = 72;
/** A bar every this often, each this far from the last */
const BAR_MS = 80;
const BAR_STEP = 6;

/** The voice, drawn as bars that glide in from the right */
function VoiceBars({ recording }: { recording: React.RefObject<Recording | null> }) {
  const clock = useRef<HTMLSpanElement | null>(null);
  const strip = useRef<HTMLSpanElement | null>(null);

  // Drawn straight onto the page: every frame is too often for React
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const heard: number[] = Array(BARS).fill(0);
    let drawn = 0;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const note = recording.current;
      if (!note || !clock.current || !strip.current) return;
      const steps = (performance.now() - note.startedAt) / BAR_MS;
      if (Math.floor(steps) !== drawn) {
        drawn = Math.floor(steps);
        clock.current.textContent = noteClock(steps * BAR_MS);
        // Where the browser won't say how loud it is, the bars stay level
        heard.push(note.level() ?? 0.3);
        heard.shift();
        heard.forEach((level, i) => {
          (strip.current!.children[i] as HTMLElement).style.height = `${Math.round(3 + level * 23)}px`;
        });
      }
      // Between two bars only the strip moves, which costs a phone nothing
      if (!still) strip.current.style.transform = `translate3d(${(1 - (steps % 1)) * BAR_STEP}px, 0, 0)`;
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [recording]);

  return (
    <>
      <span aria-hidden="true" className="flex-1 min-w-0 h-7 overflow-hidden flex justify-end">
        <span ref={strip} className="flex-shrink-0 h-7 flex items-center gap-[3px] will-change-transform">
          {Array.from({ length: BARS }, (_, i) => (
            <i key={i} className="flex-shrink-0 w-[3px] h-[3px] rounded-full bg-clay" />
          ))}
        </span>
      </span>
      <span ref={clock} className="flex-shrink-0 text-[13px] text-ink-muted tabular-nums">
        0:00
      </span>
    </>
  );
}

const STAGE_WORDS: Record<VoiceStage, string> = {
  idle: '',
  opening: 'Starting the mic…',
  listening: 'Listening',
  writing: 'Writing it down…',
};

export default function Composer({
  value,
  onChange,
  onSubmit,
  placeholder,
  sendLabel,
  busy,
  canSend,
  imageInputId,
  onImageChange,
  locked = false,
  inputRef,
  voice,
}: ComposerProps) {
  // What is in the box when the words arrive, not when they were spoken
  const typed = useRef(value);
  typed.current = value;
  const talk = useVoiceNote({
    warm: () => voice?.warm(),
    write: (note) => voice!.write(note),
    onWords: (words) => onChange(addSpoken(typed.current, words)),
    onProblem: (message) => voice?.onProblem(message),
  });
  const talking = talk.stage !== 'idle';

  // While they talk the box is not a form: Enter means done, not send
  const handleSubmit = (event: React.FormEvent) => {
    if (!talking) return onSubmit(event);
    event.preventDefault();
    talk.finish();
  };

  // Started from the keyboard, the mic it was started from is gone: the
  // cursor goes to the tick, and back to the mic afterwards
  const mic = useRef<HTMLButtonElement | null>(null);
  const done = useRef<HTMLButtonElement | null>(null);
  const byKeyboard = useRef(false);
  useEffect(() => {
    if (!byKeyboard.current) return;
    if (talking) done.current?.focus();
    else {
      byKeyboard.current = false;
      mic.current?.focus();
    }
  }, [talking]);

  return (
    // The buttons stay level with the last line as the text box grows
    <form
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && talking) talk.cancel();
      }}
      className={`relative flex items-end gap-1 pl-1 pr-1.5 py-1.5 bg-paper-raised border rounded-[22px] shadow-composer transition-colors duration-150 focus-within:border-line-strong ${
        talking ? 'border-line-strong' : 'border-line'
      }`}
    >
      <label
        aria-label="Add a photo"
        className={`flex-shrink-0 w-10 h-[38px] flex items-center justify-center rounded-full text-ink-muted hover:text-ink active:text-ink cursor-pointer transition-colors duration-150 ${
          talking ? 'invisible' : ''
        }`}
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M4 8h3l2-3h6l2 3h3v11H4z" />
          <circle cx="12" cy="13" r="3.5" strokeWidth={1.7} />
        </svg>
        <input
          id={imageInputId}
          type="file"
          accept="image/*"
          onChange={onImageChange}
          className="hidden"
          disabled={locked}
        />
      </label>

      {/* While they talk, what was typed stays in sight above the voice. The
          text box is never taken away: that would close the phone's keyboard. */}
      <div className={`flex flex-1 min-w-0 ${talking ? (value ? 'pb-[38px]' : 'opacity-0') : ''}`}>
        <GrowingTextBox
          value={value}
          onChange={onChange}
          inputRef={inputRef}
          placeholder={placeholder}
          disabled={locked}
        />
      </div>

      {talking && (
        <div className="absolute left-1 right-[52px] bottom-1.5 h-[38px] flex items-center gap-2.5">
          <button
            type="button"
            {...onTap(talk.cancel)}
            aria-label="Cancel the voice note"
            className="flex-shrink-0 w-10 h-[38px] -mr-1.5 flex items-center justify-center rounded-full text-ink-muted hover:text-ink active:text-ink transition-colors duration-150"
          >
            <svg {...ICON} className="w-5 h-5" strokeWidth={1.8}>
              <path d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          <span className={`flex-shrink-0 text-[15px] ${talk.stage === 'listening' ? 'text-ink' : 'text-ink-muted'}`}>
            {STAGE_WORDS[talk.stage]}
          </span>
          {talk.stage === 'listening' && <VoiceBars recording={talk.recording} />}
        </div>
      )}
      <span role="status" className="sr-only">
        {STAGE_WORDS[talk.stage]}
      </span>

      {voice && !talking && (
        <button
          ref={mic}
          type="button"
          disabled={locked}
          {...onTap((event) => {
            byKeyboard.current = event.type === 'click' && event.detail === 0;
            talk.start();
          })}
          aria-label="Talk instead of typing"
          className="flex-shrink-0 w-[38px] h-[38px] rounded-full flex items-center justify-center text-ink-muted hover:text-ink active:text-ink transition-colors duration-150 disabled:cursor-default"
        >
          <svg {...ICON} className="w-5 h-5" strokeWidth={1.8}>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V21" />
          </svg>
        </button>
      )}

      {/* Send: the one filled button on the screen. While the food is being
          worked out it keeps its place and shows a spinner. While they talk
          its place is taken by the tick that ends the note. */}
      {talking ? (
        <button
          key="done"
          ref={done}
          type="button"
          {...onTap(talk.finish)}
          aria-disabled={talk.stage !== 'listening'}
          aria-label={talk.stage === 'writing' ? 'Writing it down' : 'Done talking'}
          className={`${ROUND} ${talk.stage === 'opening' ? 'opacity-40' : ''}`}
        >
          {talk.stage === 'writing' ? (
            SPINNER
          ) : (
            <svg {...ICON} className="w-5 h-5" strokeWidth={2.2}>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          )}
        </button>
      ) : (
        <button
          key="send"
          type="submit"
          disabled={busy || !canSend}
          aria-label={busy ? 'Working it out' : sendLabel}
          className={`${ROUND} disabled:hover:brightness-100 disabled:active:scale-100 disabled:cursor-default`}
        >
          {busy ? (
            SPINNER
          ) : (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 19V5m0 0l-6 6m6-6l6 6" />
            </svg>
          )}
        </button>
      )}
    </form>
  );
}
