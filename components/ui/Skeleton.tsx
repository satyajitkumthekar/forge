/**
 * Skeleton - loading placeholders that match the shape of real content,
 * so nothing flashes or jumps when data lands.
 */

import React from 'react';

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton-shimmer rounded-md ${className}`} />;
}

/** One food-entry table row */
export function SkeletonRow() {
  return (
    <div className="flex items-center py-3.5 px-3">
      <Skeleton className="h-3.5 flex-1 max-w-[45%]" />
      <Skeleton className="h-3.5 w-9 ml-auto mr-4" />
      <Skeleton className="h-3.5 w-9 mr-12" />
    </div>
  );
}

/** One dashboard stat tile */
export function SkeletonStat() {
  return (
    <div className="bg-paper-raised rounded-card border border-line p-4 shadow-card">
      <Skeleton className="h-3 w-20 mb-2" />
      <Skeleton className="h-7 w-16 mb-1.5" />
      <Skeleton className="h-3 w-12" />
    </div>
  );
}

/** One of the day's totals: its name, the big number and the thin bar */
export function SkeletonTotal() {
  return (
    <div>
      <Skeleton className="h-3 w-14" />
      <Skeleton className="mt-2.5 h-7 w-28" />
      <Skeleton className="mt-3 h-1 w-full" />
    </div>
  );
}
