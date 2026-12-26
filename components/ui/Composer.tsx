/**
 * Composer - the typing bar food is sent from: one white box that holds the
 * photo button, the text box (it grows up to five lines) and the round clay
 * send button. Track and the meal builder both end in one, so logging a food
 * and adding one to a saved meal work the same way.
 *
 * The box is the frame: the text box inside has no edge of its own, and the
 * frame's edge darkens while the cursor is in it.
 *
 * With `voice` there is a mic beside Send: held, it listens, and the words
 * land in the box to be checked and sent. They are never sent by themselves.
 */

import React, { useEffect, useRef } from 'react';
import GrowingTextBox from '@/components/ui/GrowingTextBox';
import { useHoldToTalk } from '@/lib/use-hold-to-talk';
import type { Recording } from '@/lib/voice-recorder';
import { toast } from '@/lib/toast';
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
  voice?: { write: (note: Blob) => Promise<string>; onProblem: (message: string) => void };
}

const SPINNER = (
  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
  </svg>
);

function MicIcon({ className, crossed = false }: { className: string; crossed?: boolean }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
      {crossed ? (
        <path d="M6 18L18 6M6 6l12 12" />
      ) : (
        <>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11.5a7 7 0 0 0 14 0M12 18.5V21" />
        </>
      )}
    </svg>
  );
}

const BARS = 72;
const BAR_MS = 80;

/** What the box shows while the mic is held: the time, the voice, the way out */
function ListeningRow({ recording, cancelling }: { recording: React.RefObject<Recording | null>; cancelling: boolean }) {
  const clock = useRef<HTMLSpanElement | null>(null);
  const bars = useRef<HTMLSpanElement | null>(null);

  // Drawn straight onto the page: many times a second is too often for React
  useEffect(() => {
    const heard: number[] = Array(BARS).fill(0);
    const draw = () => {
      const note = recording.current;
      if (!note || !clock.current || !bars.current) return;
      clock.current.textContent = noteClock(performance.now() - note.startedAt);
      // Where the browser won't say how loud it is, the bars stay level
      heard.push(note.level() ?? 0.3);
      heard.shift();
      heard.forEach((level, i) => {
        (bars.current!.children[i] as HTMLElement).style.height = `${Math.round(3 + level * 23)}px`;
      });
    };
    draw();
    const timer = setInterval(draw, BAR_MS);
    return () => clearInterval(timer);
  }, [recording]);

  return (
    <div className="absolute left-4 right-[104px] bottom-1.5 h-[38px] flex items-center gap-2.5 pointer-events-none">
      <span ref={clock} className="flex-shrink-0 w-7 text-[13px] text-ink-muted tabular-nums">
        0:00
      </span>
      <span
        ref={bars}
        aria-hidden="true"
        className={`flex-1 min-w-0 h-7 flex items-center justify-end gap-[3px] overflow-hidden transition-opacity duration-150 ${cancelling ? 'opacity-30' : ''}`}
      >
        {Array.from({ length: BARS }, (_, i) => (
          <i key={i} className="flex-shrink-0 w-[3px] h-[3px] rounded-full bg-clay" />
        ))}
      </span>
      <span className={`flex-shrink-0 text-xs whitespace-nowrap ${cancelling ? 'text-danger font-medium' : 'text-ink-muted'}`}>
        {cancelling ? 'Let go to cancel' : 'Slide to cancel'}
      </span>
    </div>
  );
}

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
  // What is in the box when the words arrive, not when the mic was let go
  const typed = useRef(value);
  typed.current = value;
  const talk = useHoldToTalk({
    write: (note) => voice!.write(note),
    onWords: (words) => onChange(addSpoken(typed.current, words)),
    onProblem: (message) => voice?.onProblem(message),
    onHint: toast.info,
  });
  const listening = talk.stage === 'listening';
  const writing = talk.stage === 'writing';

  // A long touch on an iPhone selects text and opens a menu; only a listener
  // that is not passive can stop that, and React's are
  const mic = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const button = mic.current;
    const keep = (event: TouchEvent) => event.preventDefault();
    button?.addEventListener('touchstart', keep, { passive: false });
    return () => button?.removeEventListener('touchstart', keep);
  }, []);

  return (
    // The buttons stay level with the last line as the text box grows
    <form
      onSubmit={onSubmit}
      className={`relative flex items-end gap-1 pl-1 pr-1.5 py-1.5 bg-paper-raised border rounded-[22px] shadow-composer transition-colors duration-150 focus-within:border-line-strong ${
        listening ? 'z-10 border-line-strong' : 'border-line'
      }`}
    >
      <label
        aria-label="Add a photo"
        className={`flex-shrink-0 w-10 h-[38px] flex items-center justify-center rounded-full text-ink-muted hover:text-ink active:text-ink cursor-pointer transition-colors duration-150 ${
          listening ? 'invisible' : ''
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

      {/* While listening, what was typed stays in sight above the voice. The
          text box is never taken away: that would close the phone's keyboard
          and move the mic from under the finger. */}
      <div className={`flex flex-1 min-w-0 ${listening ? (value ? 'pb-[38px]' : 'opacity-0') : ''}`}>
        <GrowingTextBox
          value={value}
          onChange={onChange}
          inputRef={inputRef}
          placeholder={writing ? 'Writing it down…' : placeholder}
          disabled={locked}
        />
      </div>

      {listening && <ListeningRow recording={talk.recording} cancelling={talk.cancelling} />}

      {voice && (
        <button
          ref={mic}
          type="button"
          data-no-swipe
          disabled={locked || writing}
          aria-label={writing ? 'Writing it down' : 'Hold to talk'}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            talk.start(event.clientX);
          }}
          onPointerMove={(event) => talk.slide(event.clientX)}
          onPointerUp={talk.finish}
          onPointerCancel={talk.finish}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') talk.cancel();
            if (event.key !== ' ' && event.key !== 'Enter') return;
            event.preventDefault();
            if (!event.repeat) talk.start(0);
          }}
          onKeyUp={(event) => {
            if (event.key === ' ' || event.key === 'Enter') talk.finish();
          }}
          onBlur={talk.finish}
          className="relative flex-shrink-0 w-[38px] h-[38px] rounded-full flex items-center justify-center text-ink-muted hover:text-ink transition-colors duration-150 touch-none select-none [-webkit-touch-callout:none] disabled:cursor-default"
        >
          {/* Under the finger the mic grows, over the space Send leaves */}
          {listening && (
            <span
              className={`absolute w-[72px] h-[72px] left-1/2 top-1/2 -ml-[17px] -mt-[46px] rounded-full ring-[9px] flex items-center justify-center text-white animate-fade-in transition-colors duration-150 ${
                talk.cancelling ? 'bg-danger ring-danger/20' : 'bg-clay ring-clay/20'
              }`}
            >
              <MicIcon className="w-7 h-7" crossed={talk.cancelling} />
            </span>
          )}
          {writing ? SPINNER : <MicIcon className={`w-5 h-5 ${talk.stage === 'opening' ? 'text-clay' : ''}`} />}
        </button>
      )}
      <span role="status" className="sr-only">
        {listening ? 'Listening' : writing ? 'Writing it down' : ''}
      </span>

      {/* Send: the one filled button on the screen. While the food is being
          worked out it keeps its place and shows a spinner. */}
      <button
        type="submit"
        disabled={busy || writing || !canSend}
        aria-label={busy ? 'Working it out' : sendLabel}
        className={`flex-shrink-0 w-[38px] h-[38px] rounded-full bg-clay text-white flex items-center justify-center transition duration-150 ease-out hover:brightness-105 active:scale-[0.95] disabled:hover:brightness-100 disabled:active:scale-100 disabled:cursor-default ${
          listening ? 'invisible' : ''
        }`}
      >
        {busy ? (
          SPINNER
        ) : (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 19V5m0 0l-6 6m6-6l6 6" />
          </svg>
        )}
      </button>
    </form>
  );
}
