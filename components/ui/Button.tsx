/**
 * Button - shared button primitive.
 *
 * Variants:
 *   primary     the one filled dark button on a screen (Save, Continue,
 *               Finish workout)
 *   secondary   an outlined white button, only where a screen needs a
 *               second button with an edge (Cancel in a dialog, Try again)
 *   ghost       a quiet button with no edge that tints on press
 *   destructive a filled red button, for confirming a delete
 *   text        plain words: every other action ("Add to this meal",
 *               "Edit", "Sign out"). Ink, 14px (13px at size "sm"), weight
 *               500, no border, fill or side padding (the words line up
 *               with the text around them; add px-* for room), and always
 *               a 44px tall hit area. Put an icon before the words as a
 *               child if the action has one.
 *
 * Filled and outlined buttons have 12px corners, not pill ends.
 *
 * Sizes: "md" (default) is 44px tall; "sm" is 36px for dense rows. The text
 * variant keeps its 44px hit area at both sizes and only changes the type size.
 */

import React from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'text';
type Size = 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  fullWidth?: boolean;
}

const variantClasses: Record<Exclude<Variant, 'text'>, string> = {
  primary: 'bg-ink text-ink-on hover:bg-ink-soft disabled:bg-ink-faint',
  secondary: 'bg-paper-raised text-ink border border-line hover:bg-paper-inset active:bg-paper-deep disabled:text-ink-faint',
  ghost: 'text-ink-soft hover:bg-paper-inset active:bg-paper-deep disabled:text-ink-faint',
  destructive: 'bg-danger text-ink-on hover:brightness-110 disabled:bg-ink-faint',
};

const sizeClasses: Record<Size, string> = {
  sm: 'min-h-[36px] px-3.5 text-[13px]',
  md: 'min-h-[44px] px-5 text-[15px]',
};

const textSizeClasses: Record<Size, string> = {
  sm: 'text-[13px]',
  md: 'text-sm',
};

export default function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const look =
    variant === 'text'
      ? // Plain words: the hit area stays 44px while the words sit flush
        `min-h-[44px] min-w-[44px] rounded-ctrl text-ink hover:text-ink-soft active:opacity-70 disabled:text-ink-faint ${textSizeClasses[size]}`
      : `rounded-btn active:scale-[0.97] disabled:active:scale-100 ${variantClasses[variant]} ${sizeClasses[size]}`;

  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 font-medium transition duration-150 ease-spring disabled:cursor-not-allowed ${look} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
