/**
 * FrequentItems Component - Quick add
 * Frequently logged foods and saved meals as small cream chips. One tap logs
 * it again. The chip shows just the name; its numbers are in the tooltip and
 * in what a screen reader announces.
 */

import React from 'react';
import type { FrequentItem, MacroVisibility } from '@/types';
import { DEFAULT_MACRO_VISIBILITY } from '@/utils/macros';

interface FrequentItemsProps {
  items: FrequentItem[];
  onItemClick: (item: FrequentItem) => void;
  /** Which numbers this person sees. Chips stay compact: calories and
   *  protein only, never the optional numbers. */
  visibility?: MacroVisibility;
}

export default function FrequentItems({ items, onItemClick, visibility = DEFAULT_MACRO_VISIBILITY }: FrequentItemsProps) {
  if (!items || items.length === 0) return null;

  return (
    <div>
      <h3 className="mx-0.5 mb-2 text-[13px] font-semibold text-ink">Quick add</h3>
      <div className="flex flex-wrap gap-2">
        {items.map((item, index) => {
          const isMeal = item.type === 'meal';
          const details = [
            isMeal ? `${item.itemCount} items` : null,
            visibility.calories ? `${item.calories} cal` : null,
            visibility.protein ? `${item.protein}g protein` : null,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <button
              key={isMeal ? `meal-${item.mealId}` : `item-${index}`}
              onClick={() => onItemClick(item)}
              className="max-w-full h-[34px] px-3.5 inline-flex items-center gap-1.5 rounded-full border border-line bg-paper-raised text-[13px] text-ink hover:bg-paper-inset active:bg-paper-deep active:scale-[0.97] transition duration-150 ease-out"
              title={details ? `${item.name} · ${details}` : item.name}
              aria-label={`Add ${item.name}${isMeal ? ', a saved meal' : ''}${details ? `. ${details}` : ''}`}
            >
              {isMeal && (
                <svg className="w-3.5 h-3.5 text-ink-muted flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M7 3v8M5 3v4a2 2 0 004 0V3M7 11v10M17 3c-1.7 0-3 2-3 5v4h3v9" />
                </svg>
              )}
              <span className="truncate">{item.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
