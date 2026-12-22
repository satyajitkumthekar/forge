/**
 * EmptyState - what an empty list says: one plain line, and a quieter one
 * under it. It sits straight on the page, with no card and no picture.
 */

import React from 'react';

interface EmptyStateProps {
  title: string;
  subtitle?: string;
}

export default function EmptyState({ title, subtitle }: EmptyStateProps) {
  return (
    <div className="px-6 py-10 text-center">
      <p className="text-[15px] text-ink">{title}</p>
      {subtitle && <p className="mt-1 text-[13px] text-ink-muted">{subtitle}</p>}
    </div>
  );
}
