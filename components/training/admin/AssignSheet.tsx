/**
 * AssignSheet - put a program on a client's calendar: pick the program (and
 * the client, when opened from the library), pick a start date, see exactly
 * what will happen (count, first and last workout, anything it replaces),
 * then Assign. The preview comes from the server, so it matches what Assign
 * will do.
 */

import React, { useEffect, useRef, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { FieldLabel, SelectBox } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import type { AssignPreview, AssignResult, Program } from '@/types/training';
import { addDays, dayShort, plural, programSummary, trainingErrorMessage, weekStartOf } from '@/utils/training';

export interface ClientOption {
  id: string;
  name: string;
}

interface AssignSheetProps {
  open: boolean;
  today: string;
  /** Fixed client (from the client's page) */
  client?: ClientOption | null;
  /** Choices when no client is fixed (from the library) */
  clients?: ClientOption[];
  /** Fixed program (from a program card) */
  program?: Program | null;
  onClose: () => void;
  onAssigned: (result: AssignResult, client: ClientOption, program: Program) => void;
}

export default function AssignSheet({ open, today, client, clients = [], program, onClose, onAssigned }: AssignSheetProps) {
  const [programs, setPrograms] = useState<Program[] | null>(program ? [program] : null);
  const [programId, setProgramId] = useState<string>(program?.id ?? '');
  const [clientId, setClientId] = useState<string>(client?.id ?? '');
  const [start, setStart] = useState(today);
  const [preview, setPreview] = useState<AssignPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  useEffect(() => {
    if (!open) return;
    setProgramId(program?.id ?? '');
    setClientId(client?.id ?? '');
    setStart(today);
    setPreview(null);
    setPreviewError(null);
    setError(null);
    setBusy(false);
    if (program) setPrograms([program]);
    else {
      setPrograms(null);
      db.training
        .listPrograms()
        .then(setPrograms)
        .catch((err) => setError(trainingErrorMessage(err, "Couldn't load your programs.")));
    }
  }, [open, program, client, today]);

  const maxStart = addDays(today, 366);
  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(start) && start >= today && start <= maxStart;

  // Ask the server what Assign would do, whenever the choice changes
  useEffect(() => {
    if (!open || !programId || !clientId || !validStart) {
      latest.current++;
      setPreview(null);
      setLoadingPreview(false);
      return;
    }
    const request = ++latest.current;
    setLoadingPreview(true);
    setPreviewError(null);
    const timer = setTimeout(() => {
      db.training
        .assignPreview(clientId, programId, start, today)
        .then((result) => {
          if (request === latest.current) setPreview(result);
        })
        .catch((err) => {
          if (request === latest.current) {
            setPreview(null);
            setPreviewError(trainingErrorMessage(err, "Couldn't check this. Try again."));
          }
        })
        .finally(() => {
          if (request === latest.current) setLoadingPreview(false);
        });
    }, 150);
    return () => clearTimeout(timer);
  }, [open, programId, clientId, start, today, validStart]);

  const chosenProgram = programs?.find((p) => p.id === programId) ?? null;
  const chosenClient = client ?? clients.find((c) => c.id === clientId) ?? null;

  const assign = async () => {
    if (!chosenProgram || !chosenClient || !validStart) return;
    setBusy(true);
    setError(null);
    try {
      const result = await db.training.assign(chosenClient.id, chosenProgram.id, start, today);
      onAssigned(result, chosenClient, chosenProgram);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't assign the program. Try again."));
      setBusy(false);
    }
  };

  const quick = [
    { label: 'Today', date: today },
    { label: 'Tomorrow', date: addDays(today, 1) },
    { label: 'Next Monday', date: addDays(weekStartOf(today), 7) },
  ];

  return (
    <Sheet
      open={open}
      size="lg"
      title={chosenClient ? `Assign a program to ${chosenClient.name}` : 'Assign a program'}
      subtitle="Workouts go straight onto their calendar"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button className="flex-1" onClick={assign} disabled={busy || !preview || loadingPreview || !chosenProgram || !chosenClient}>
            {busy ? 'Assigning…' : preview?.replaces.length ? 'Replace and assign' : 'Assign'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!client && (
          <SelectBox id="assign-client" label="Client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">{clients.length ? 'Choose a client' : 'No clients yet'}</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectBox>
        )}

        {program ? (
          <div>
            <FieldLabel>Program</FieldLabel>
            <div className="rounded-ctrl border border-line bg-paper-inset px-3 py-2.5">
              <div className="text-sm font-medium text-ink">{program.name}</div>
              <div className="text-xs text-ink-muted">{programSummary(program.content)}</div>
            </div>
          </div>
        ) : programs === null ? (
          <Skeleton className="h-11 w-full rounded-ctrl" />
        ) : programs.length === 0 ? (
          <p className="text-sm text-ink-muted">No programs in the library yet. Build one first in the Training library.</p>
        ) : (
          <SelectBox id="assign-program" label="Program" value={programId} onChange={(e) => setProgramId(e.target.value)}>
            <option value="">Choose a program</option>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({programSummary(p.content)})
              </option>
            ))}
          </SelectBox>
        )}

        <div>
          <FieldLabel htmlFor="assign-start">Starts</FieldLabel>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {quick.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => setStart(q.date)}
                className={`min-h-[36px] px-3 rounded-full text-xs font-medium border transition duration-150 ease-spring active:scale-[0.97] ${
                  start === q.date ? 'bg-ink text-white border-ink' : 'bg-paper-inset text-ink border-line hover:bg-paper-deep'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
          <input
            id="assign-start"
            type="date"
            value={start}
            min={today}
            max={maxStart}
            onChange={(e) => setStart(e.target.value)}
            className="w-full px-3 py-2.5 text-base border border-line-strong rounded-ctrl bg-paper-raised text-ink font-medium focus:outline-none focus:ring-1 focus:ring-ink-muted"
          />
          {!validStart && start && <p className="mt-1 text-xs text-danger">Pick a start date from today to a year ahead.</p>}
        </div>

        {/* What will happen */}
        {programId && chosenClient && validStart && (
          <div className="rounded-card border border-line bg-paper-inset px-4 py-3" aria-live="polite">
            {loadingPreview && !preview ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ) : previewError ? (
              <p className="text-sm text-danger">{previewError}</p>
            ) : preview ? (
              <div className={`space-y-1 transition-opacity duration-150 ${loadingPreview ? 'opacity-60' : ''}`}>
                <p className="text-sm font-semibold text-ink tabular-nums">
                  {preview.sessions > 0 && preview.first_date && preview.last_date
                    ? `${plural(preview.sessions, 'workout')} · ${dayShort(preview.first_date)} to ${dayShort(preview.last_date, preview.last_date.slice(0, 4) !== today.slice(0, 4))}`
                    : 'Cardio habit only, no workouts'}
                </p>
                <p className="text-xs text-ink-muted">
                  {plural(preview.weeks, 'week')}, ending {dayShort(preview.end_date, true)}
                </p>
              </div>
            ) : null}
          </div>
        )}

        {preview && preview.replaces.length > 0 && (
          <div className="rounded-card border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-ink animate-fade-in">
            Replaces {preview.replaces.map((r) => `"${r.name}"`).join(' and ')}:{' '}
            {preview.removes > 0 ? `${plural(preview.removes, 'upcoming workout')} come${preview.removes === 1 ? 's' : ''} off the calendar.` : 'nothing upcoming comes off.'}{' '}
            Done and started workouts stay in their history.
          </div>
        )}

        {error && (
          <p className="text-xs text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
