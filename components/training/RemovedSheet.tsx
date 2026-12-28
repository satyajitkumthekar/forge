/**
 * RemovedSheet - the workouts taken off one week, opened from "1 removed" in
 * Calendar. Restore puts a workout back on its day at once; a failure says so
 * and it stays here.
 */

import React, { useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import type { TrainingSession } from '@/types/training';
import { dayShort } from '@/utils/training';

interface RemovedSheetProps {
  sessions: TrainingSession[];
  onClose: () => void;
  /** Resolves true once it's back on its day */
  onRestore: (session: TrainingSession) => Promise<boolean>;
}

export default function RemovedSheet({ sessions, onClose, onRestore }: RemovedSheetProps) {
  const [busy, setBusy] = useState<string | null>(null);

  const restore = async (session: TrainingSession) => {
    setBusy(session.id);
    await onRestore(session);
    setBusy(null);
  };

  return (
    <Sheet open={sessions.length > 0} title="Removed" onClose={onClose} busy={!!busy}>
      <ul className="divide-y divide-line-divider">
        {sessions.map((session) => (
          <li key={session.id} className="flex items-center gap-3 min-h-[56px] py-1.5">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-ink break-words">{session.name}</span>
              <span className="block text-xs text-ink-muted mt-0.5">
                {dayShort(session.session_date)}
                {!session.removed_by_client && ' · removed by your coach'}
              </span>
            </span>
            <Button variant="text" className="px-1 -mr-1 shrink-0" onClick={() => restore(session)} disabled={!!busy} aria-label={`Restore ${session.name}`}>
              {busy === session.id ? 'Restoring…' : 'Restore'}
            </Button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
