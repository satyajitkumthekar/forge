/**
 * Small pieces for the coach's training screens, in the quiet look: labels,
 * a text area with a character count, choice chips, a select and a compact
 * number box (hairline edges, 10px corners, no fills), weekday toggles, a
 * tappable list row, and the dialog frame the coach-side dialogs share
 * (centred on a computer, a bottom sheet on a phone).
 */

import React, { useEffect, useRef, useState } from 'react';
import DayPicker from '../DayPicker';
import Portal from '../Portal';
import { dayShort, WEEKDAY_LETTER, WEEKDAY_LONG } from '@/utils/training';

/** The edge every box shares (the mockups' input style) */
const BOX = 'rounded-[10px] border border-line bg-transparent text-ink focus:outline-none focus:border-line-strong focus:ring-1 focus:ring-ink-muted transition-colors duration-150';

export function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-medium text-ink-muted mb-1.5">
      {children}
    </label>
  );
}

export function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2">
      <div className="text-[13px] font-semibold text-ink">{children}</div>
      {right}
    </div>
  );
}

interface TextAreaProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  rows?: number;
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  autoFocus?: boolean;
}

export function TextArea({ id, label, value, onChange, max, rows = 3, placeholder, hint, disabled, autoFocus }: TextAreaProps) {
  const over = value.length > max;
  return (
    <div>
      {label && <FieldLabel htmlFor={id}>{label}</FieldLabel>}
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        className={`w-full px-3 py-2.5 text-base md:text-sm leading-relaxed placeholder:text-ink-muted/70 resize-y disabled:text-ink-muted ${BOX} ${
          over ? '!border-danger focus:!ring-danger' : ''
        }`}
      />
      {(hint || value.length > max * 0.8) && (
        <div className="mt-1 flex justify-between gap-2 text-xs">
          <span className="text-ink-muted">{hint}</span>
          {value.length > max * 0.8 && (
            <span className={`tabular-nums shrink-0 ${over ? 'text-danger' : 'text-ink-muted'}`}>
              {value.length.toLocaleString()} / {max.toLocaleString()}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface ChipsProps<T extends string> {
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel: string;
}

/** One choice from a few: the chosen one gets an ink edge, the rest a hairline */
export function Chips<T extends string>({ options, value, onChange, disabled, ariaLabel }: ChipsProps<T>) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={`min-h-[34px] px-3 rounded-full text-[13px] font-medium border transition-colors duration-150 disabled:cursor-not-allowed ${
              active
                ? 'border-ink text-ink shadow-[inset_0_0_0_0.5px_#141414]'
                : 'border-line text-ink-muted hover:text-ink hover:border-line-strong disabled:opacity-50'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface SelectBoxProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string | null;
}

export function SelectBox({ label, error, id, className = '', children, ...rest }: SelectBoxProps) {
  return (
    <div>
      {label && <FieldLabel htmlFor={id}>{label}</FieldLabel>}
      <div className="relative">
        <select
          id={id}
          className={`w-full h-10 appearance-none pl-3 pr-8 text-base md:text-[13px] disabled:text-ink-muted ${BOX} ${
            error ? '!border-danger' : ''
          } ${className}`}
          {...rest}
        >
          {children}
        </select>
        <svg
          className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-muted"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </div>
  );
}

interface NumBoxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  value: string;
  onChange: (value: string) => void;
  width?: string;
  decimal?: boolean;
}

/** A compact number box for targets, weeks and minutes (16px text on phones so they don't zoom) */
export function NumBox({ value, onChange, width = 'w-14', decimal = false, className = '', ...rest }: NumBoxProps) {
  return (
    <input
      inputMode={decimal ? 'decimal' : 'numeric'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${width} h-10 px-1 text-base md:text-sm text-center tabular-nums placeholder:text-ink-muted/70 disabled:text-ink-muted ${BOX} ${className}`}
      {...rest}
    />
  );
}

/** A plain text box in the same style (names of phases and habits) */
export const TextBox = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function TextBox(
  { className = '', ...rest },
  ref
) {
  return <input ref={ref} className={`h-10 px-3 text-base md:text-sm placeholder:text-ink-muted/70 disabled:text-ink-muted ${BOX} ${className}`} {...rest} />;
});

/** M T W T F S S: the chosen days get an ink ring. `on` is Monday first. */
export function DayToggles({ on, onToggle, label, disabled }: { on: boolean[]; onToggle: (day: number) => void; label: string; disabled?: boolean }) {
  return (
    <div className="flex gap-1" role="group" aria-label={label}>
      {WEEKDAY_LETTER.map((letter, d) => (
        <button
          key={d}
          type="button"
          onClick={() => onToggle(d)}
          disabled={disabled}
          aria-pressed={on[d]}
          aria-label={WEEKDAY_LONG[d]}
          className={`h-7 w-7 shrink-0 rounded-full text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed ${
            on[d] ? 'border-[1.5px] border-ink text-ink' : 'border border-line text-ink-faint hover:border-line-strong hover:text-ink-muted'
          }`}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}

interface DateFieldProps {
  id: string;
  value: string;
  onChange: (date: string) => void;
  min: string;
  max: string;
  today: string;
  disabled?: boolean;
}

/** A day in a box ("Mon 4 Jan 2027"); tapping it opens a small calendar under it */
export function DateField({ id, value, onChange, min, max, today, disabled }: DateFieldProps) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        id={id}
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-expanded={open}
        className={`h-10 px-3 inline-flex items-center gap-2 text-sm tabular-nums disabled:text-ink-muted ${BOX} ${open ? '!border-line-strong' : ''}`}
      >
        <svg className="w-4 h-4 text-ink-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        {dayShort(value, true)}
      </button>
      {open && (
        <div className="mt-2 max-w-[340px] animate-fade-in">
          <DayPicker
            min={min}
            max={max}
            value={value}
            today={today}
            onChange={(date) => {
              onChange(date);
              setOpen(false);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function PlusIcon({ className = 'w-[15px] h-[15px]' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function ChevronRight({ className = 'w-4 h-4 text-ink-faint' }: { className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

export function ChevronLeft({ className = 'w-[18px] h-[18px]' }: { className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function CloseIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** The one black button of a full-screen editor (38px, in its header) */
export function PillButton({ children, onPress, disabled }: { children: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="h-[38px] px-4 shrink-0 rounded-full bg-ink text-white text-sm font-medium hover:bg-ink-soft active:scale-[0.97] disabled:bg-ink-faint disabled:active:scale-100 transition duration-150"
    >
      {children}
    </button>
  );
}

/** A full-screen editor's header: back, the title with a quiet line under it, and its one action */
export function BuilderHeader({
  title,
  subtitle,
  onBack,
  backDisabled,
  action,
  width = 760,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onBack: () => void;
  backDisabled?: boolean;
  action?: React.ReactNode;
  width?: number;
}) {
  return (
    <div className="shrink-0 border-b border-line bg-paper" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
      <div className="mx-auto px-4 md:px-6 min-h-[64px] py-2.5 flex items-center gap-2" style={{ maxWidth: width }}>
        <button
          type="button"
          onClick={onBack}
          disabled={backDisabled}
          className="w-10 h-10 -ml-2.5 shrink-0 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150 disabled:opacity-40"
          aria-label="Back"
        >
          <ChevronLeft />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-[17px] font-semibold tracking-[-0.01em] text-ink truncate">{title}</h1>
          {subtitle && <p className="text-xs text-ink-muted truncate">{subtitle}</p>}
        </div>
        {action}
      </div>
    </div>
  );
}

/** A card's last row: an action in words with a + before it */
export function AddRow({ children, onPress, disabled, className = '' }: { children: React.ReactNode; onPress: () => void; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className={`min-h-[48px] px-5 flex items-center gap-2 text-sm font-medium text-ink hover:bg-paper-inset/60 transition-colors duration-150 disabled:text-ink-faint disabled:cursor-not-allowed disabled:hover:bg-transparent ${className}`}
    >
      <PlusIcon />
      {children}
    </button>
  );
}

/** A small × for taking a row out */
export function RemoveButton({ label, onPress, disabled, className = '' }: { label: string; onPress: () => void; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-full text-ink-faint hover:text-ink hover:bg-paper-inset transition-colors duration-150 disabled:opacity-40 ${className}`}
    >
      <CloseIcon />
    </button>
  );
}

interface ListRowProps {
  title: React.ReactNode;
  meta?: React.ReactNode;
  /** Quiet words on the right, before the chevron ("3 to come") */
  right?: React.ReactNode;
  onPress: () => void;
  disabled?: boolean;
  /** Draw the chevron (default) */
  chevron?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** A whole tappable row: a name, a quiet line under it, words on the right and a chevron */
export function ListRow({ title, meta, right, onPress, disabled, chevron = true, className = '', ...rest }: ListRowProps) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-label={rest['aria-label']}
      className={`w-full flex items-center gap-3 min-h-[52px] py-2 px-5 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150 disabled:opacity-60 disabled:cursor-not-allowed ${className}`}
    >
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-ink break-words">{title}</span>
        {meta && <span className="block text-xs text-ink-muted mt-px tabular-nums">{meta}</span>}
      </span>
      {right != null && <span className="text-[13px] text-ink-muted tabular-nums shrink-0">{right}</span>}
      {chevron && <ChevronRight />}
    </button>
  );
}

interface DialogFrameProps {
  open: boolean;
  title: string;
  subtitle?: React.ReactNode;
  onClose: () => void;
  /** Saving: Escape and the backdrop don't close it, so a failure has somewhere to show */
  busy?: boolean;
  /** A step back inside the dialog (a ‹ before the title) */
  onBack?: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Its widest on a computer, in px */
  width?: number;
}

/**
 * The coach-side dialog: centred on a computer (a cream panel, 20px corners,
 * the soft overlay shadow), a bottom sheet on a phone. A title, an optional
 * line under it, Close as words, a scrolling body and an optional footer.
 */
export function DialogFrame({ open, title, subtitle, onClose, busy = false, onBack, footer, children, width = 560 }: DialogFrameProps) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[80] flex items-end md:items-center justify-center md:p-6" role="dialog" aria-modal="true" aria-label={title}>
        <div className="absolute inset-0 bg-ink/40 animate-fade-in" onClick={() => !busy && onClose()} />
        <div
          ref={panel}
          tabIndex={-1}
          className="relative w-full flex flex-col max-h-[92vh] md:max-h-[86vh] bg-paper-raised border border-line rounded-t-[20px] md:rounded-[20px] shadow-overlay animate-sheet-up outline-none"
          style={{ maxWidth: width, paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3 shrink-0">
            <div className="flex items-start gap-1 min-w-0">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  disabled={busy}
                  aria-label="Back"
                  className="-ml-2.5 -mt-1 w-8 h-8 shrink-0 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset transition-colors duration-150 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              <div className="min-w-0">
                <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink break-words">{title}</h2>
                {subtitle && <div className="text-[13px] text-ink-muted mt-0.5">{subtitle}</div>}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="-mt-1.5 h-8 shrink-0 text-sm font-medium text-ink hover:text-ink-soft disabled:text-ink-faint transition-colors duration-150"
            >
              Close
            </button>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-4">{children}</div>
          {footer && <div className="shrink-0 px-6 pt-2 pb-5 flex items-center justify-end gap-5">{footer}</div>}
        </div>
      </div>
    </Portal>
  );
}

/** A dialog footer's quiet way out ("Cancel"), as words */
export function TextButton({ children, onPress, disabled, className = '' }: { children: React.ReactNode; onPress: () => void; disabled?: boolean; className?: string }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className={`h-10 text-sm font-medium text-ink hover:text-ink-soft disabled:text-ink-faint disabled:cursor-not-allowed transition-colors duration-150 ${className}`}
    >
      {children}
    </button>
  );
}

/** A quiet error line, in plain words */
export function ErrorLine({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p className="text-[13px] text-danger leading-snug" role="alert">
      {children}
    </p>
  );
}
