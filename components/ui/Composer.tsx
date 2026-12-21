/**
 * Composer - the typing bar food is sent from: one white box that holds the
 * photo button, the text box (it grows up to five lines) and the round clay
 * send button. Track and the meal builder both end in one, so logging a food
 * and adding one to a saved meal work the same way.
 *
 * The box is the frame: the text box inside has no edge of its own, and the
 * frame's edge darkens while the cursor is in it.
 */

import React from 'react';
import GrowingTextBox from '@/components/ui/GrowingTextBox';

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
}: ComposerProps) {
  return (
    // The buttons stay level with the last line as the text box grows
    <form
      onSubmit={onSubmit}
      className="flex items-end gap-1 pl-1 pr-1.5 py-1.5 bg-paper-raised border border-line rounded-[22px] shadow-composer transition-colors duration-150 focus-within:border-line-strong"
    >
      <label
        aria-label="Add a photo"
        className="flex-shrink-0 w-10 h-[38px] flex items-center justify-center rounded-full text-ink-muted hover:text-ink active:text-ink cursor-pointer transition-colors duration-150"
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

      <GrowingTextBox
        value={value}
        onChange={onChange}
        inputRef={inputRef}
        placeholder={placeholder}
        disabled={locked}
      />

      {/* Send: the one filled button on the screen. While the food is being
          worked out it keeps its place and shows a spinner. */}
      <button
        type="submit"
        disabled={busy || !canSend}
        aria-label={busy ? 'Working it out' : sendLabel}
        className="flex-shrink-0 w-[38px] h-[38px] rounded-full bg-clay text-white flex items-center justify-center transition duration-150 ease-out hover:brightness-105 active:scale-[0.95] disabled:hover:brightness-100 disabled:active:scale-100 disabled:cursor-default"
      >
        {busy ? (
          <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>
        ) : (
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M12 19V5m0 0l-6 6m6-6l6 6" />
          </svg>
        )}
      </button>
    </form>
  );
}
