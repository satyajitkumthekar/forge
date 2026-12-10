/**
 * Card - shared surface primitive: flat cream with a hairline edge, no
 * shadow. Rows inside one card are split by dividers (divide-line-divider),
 * never by boxes inside the card.
 *
 * `translucent` is kept so older callers still compile; the frosted look is
 * gone, so it draws the same flat card.
 */

import React from 'react';

interface CardProps {
  /** @deprecated The frosted look is gone; this now draws the plain card */
  translucent?: boolean;
  className?: string;
  children: React.ReactNode;
}

export default function Card({ className = '', children }: CardProps) {
  return <div className={`bg-paper-raised rounded-card border border-line ${className}`}>{children}</div>;
}
