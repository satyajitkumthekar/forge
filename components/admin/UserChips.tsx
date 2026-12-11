/**
 * The client chooser for the Admin grid, in two parts the page places:
 *   ClientsButton  plain words, "Clients: 3 of 44", that open and close it
 *   UserChips      the chooser: every client as a chip to tick, with
 *                  Select all and Clear. A client with nothing logged on 2
 *                  or more days of the week shows in faint red.
 * Stateless: open state, selection and every handler live in the parent.
 */

import React from 'react';
import type { CoachAnalyticsRow } from '@/types';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';

export function ClientsButton({
  selected,
  total,
  open,
  onToggleOpen,
}: {
  selected: number;
  total: number;
  open: boolean;
  onToggleOpen: () => void;
}) {
  return (
    <Button
      variant="text"
      size="sm"
      onClick={onToggleOpen}
      aria-expanded={open}
      aria-controls="client-chooser"
      className="px-1 text-ink-soft tabular-nums"
    >
      Clients: {selected} of {total}
      <svg
        className={`w-3.5 h-3.5 text-ink-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
        aria-hidden
      >
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
      </svg>
    </Button>
  );
}

interface UserChipsProps {
  users: CoachAnalyticsRow[];
  selectedUsers: Set<string>;
  /** Clients with 2+ unlogged elapsed days this week: shown in faint red */
  flaggedUsers?: Set<string>;
  onToggleUser: (userId: string) => void;
  onSelectAll: () => void;
  onClear: () => void;
}

export default function UserChips({ users, selectedUsers, flaggedUsers, onToggleUser, onSelectAll, onClear }: UserChipsProps) {
  const anyFlagged = users.some((u) => flaggedUsers?.has(u.user_id));
  return (
    <Card className="px-4 pt-1 pb-4 animate-entry-in">
      <div id="client-chooser" className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-[13px] font-semibold text-ink">Show these clients</span>
        <div className="flex items-center gap-4">
          <Button variant="text" size="sm" onClick={onSelectAll}>
            Select all
          </Button>
          <Button variant="text" size="sm" onClick={onClear}>
            Clear
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {users.map((user) => {
          const isSelected = selectedUsers.has(user.user_id);
          const isFlagged = flaggedUsers?.has(user.user_id) ?? false;
          const name = user.full_name ?? user.email;
          return (
            <button
              key={user.user_id}
              type="button"
              onClick={() => onToggleUser(user.user_id)}
              aria-pressed={isSelected}
              title={isFlagged ? `${name}: nothing logged on 2 or more days this week` : name}
              className={`h-8 rounded-full pl-2.5 pr-3 text-[13px] inline-flex items-center gap-1 max-w-[220px] transition duration-150 ${
                isFlagged
                  ? 'bg-adherence-danger text-adherence-danger-text'
                  : isSelected
                    ? 'bg-paper-raised text-ink'
                    : 'bg-paper-inset text-ink-muted hover:text-ink'
              } ${isSelected ? 'ring-1 ring-line-strong font-medium' : ''}`}
            >
              <span className="w-3.5 shrink-0 flex items-center justify-center" aria-hidden>
                {isSelected && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                )}
              </span>
              <span className="truncate">{name}</span>
            </button>
          );
        })}
      </div>
      {anyFlagged && <p className="text-xs text-ink-muted mt-3">Faint red: nothing logged on 2 or more days this week.</p>}
    </Card>
  );
}
