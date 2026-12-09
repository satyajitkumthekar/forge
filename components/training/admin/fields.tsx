/**
 * Small form pieces for the training builders, in the same style as Input:
 * a label, a text area with a character count, choice chips, a select and
 * a compact number box for set targets.
 */

import React from 'react';

export function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="block text-xs font-medium text-ink-soft mb-1.5">
      {children}
    </label>
  );
}

export function SectionLabel({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-2">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{children}</div>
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
}

export function TextArea({ id, label, value, onChange, max, rows = 3, placeholder, hint, disabled }: TextAreaProps) {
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
        className={`w-full px-3 py-2.5 text-base border rounded-ctrl bg-paper-raised text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 resize-y disabled:bg-paper-inset disabled:text-ink-muted ${
          over ? 'border-danger focus:ring-danger' : 'border-line-strong focus:ring-ink-muted'
        }`}
      />
      <div className="mt-1 flex justify-between gap-2 text-xs">
        <span className="text-ink-muted">{hint}</span>
        {value.length > max * 0.8 && (
          <span className={`tabular-nums shrink-0 ${over ? 'text-danger' : 'text-ink-faint'}`}>
            {value.length.toLocaleString()} / {max.toLocaleString()}
          </span>
        )}
      </div>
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
            className={`min-h-[36px] px-3 rounded-full text-xs font-medium border transition duration-150 ease-spring active:scale-[0.97] disabled:cursor-not-allowed ${
              active
                ? 'bg-ink text-white border-ink'
                : 'bg-paper-inset text-ink border-line hover:bg-paper-deep disabled:opacity-50'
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
          className={`w-full appearance-none pl-3 pr-9 py-2.5 text-base border rounded-ctrl bg-paper-raised text-ink font-medium focus:outline-none focus:ring-1 transition duration-150 disabled:bg-paper-inset disabled:text-ink-muted ${
            error ? 'border-danger focus:ring-danger' : 'border-line-strong focus:ring-ink-muted'
          } ${className}`}
          {...rest}
        >
          {children}
        </select>
        <svg className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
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

/** A compact number box for targets: 16px text so phones don't zoom */
export function NumBox({ value, onChange, width = 'w-14', decimal = false, className = '', ...rest }: NumBoxProps) {
  return (
    <input
      inputMode={decimal ? 'decimal' : 'numeric'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`${width} h-10 px-1 text-base text-center tabular-nums rounded-ctrl border border-line-strong bg-paper-raised text-ink font-medium placeholder:text-ink-faint placeholder:font-normal focus:outline-none focus:ring-1 focus:ring-ink-muted disabled:bg-paper-inset disabled:text-ink-muted ${className}`}
      {...rest}
    />
  );
}
