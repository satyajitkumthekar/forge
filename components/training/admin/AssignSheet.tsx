/**
 * AssignSheet - the New program dialog. Whatever it starts from, the client
 * gets their own copy (own workouts, own habits), so changing it later never
 * touches the original.
 *
 * On a client's page it asks where to start:
 *   From your library             pick one of your programs
 *   Copy another client's program pick a client, then one of their programs
 *   Build from scratch            open the program editor (onBuild)
 *   (Use again)                   a past program of theirs, preselected
 * From the library (a program card) the program is fixed and it asks for the
 * client instead.
 *
 * Then the first day. Before "Create program" one sentence gives the dates,
 * the number of workouts and whether it replaces anything. It comes from the
 * server's dry run, so it matches what creating does.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  DateField,
  DialogFrame,
  ErrorLine,
  FieldLabel,
  PillButton,
  SelectBox,
  TextButton,
} from '@/components/training/admin/fields';
import { ListSkeleton, LoadError, programMeta, useClientPrograms, useCoachClients } from '@/components/training/admin/CopyFromClientSheet';
import { db } from '@/lib/database';
import type { ClientProgramInput } from '@/lib/db-training';
import type { ClientProgram, ClientWorkout, Program, ReplacedProgram } from '@/types/training';
import { newUuid } from '@/utils/training-habits';
import { addDays, isLiveProgram, plural, programWeeks, trainingErrorMessage } from '@/utils/training';
import { copyProgram, distinctWorkouts, newProgramSentence, shortSpan } from '@/utils/client-program';

export interface ClientOption {
  id: string;
  name: string;
}

type Source = 'reuse' | 'library' | 'client' | 'scratch';

interface AssignSheetProps {
  open: boolean;
  today: string;
  /** Fixed client (their training page): the full New program dialog */
  client?: ClientOption | null;
  /** That client's programs: the default first day, and "starts after … ends" */
  clientPrograms?: ClientProgram[] | null;
  /** "Use again": one of their past programs, preselected */
  reuse?: ClientProgram | null;
  /** Choices when no client is fixed (from the library) */
  clients?: ClientOption[];
  /** Fixed library program (from a program card in the library) */
  program?: Program | null;
  onClose: () => void;
  /** It's on their calendar */
  onDone: (result: { clientProgramId: string; client: ClientOption; name: string }) => void;
  /** Build from scratch: open the program editor starting on this day */
  onBuild?: (start: string) => void;
}

interface Preview {
  sessions: number;
  end_date: string;
  replaces: ReplacedProgram[];
  removes: number;
  unlinks?: number;
}

/** The day after the latest program that's still running or coming up ends, else today (at most a year ahead) */
export function defaultStart(programs: ClientProgram[] | null | undefined, today: string): string {
  const last = (programs ?? []).filter((p) => isLiveProgram(p) && p.end_date >= today).sort((a, b) => (a.end_date < b.end_date ? 1 : -1))[0];
  const day = last ? addDays(last.end_date, 1) : today;
  const max = addDays(today, 366);
  return day > max ? max : day;
}

export default function AssignSheet({ open, today, client, clientPrograms, reuse, clients = [], program, onClose, onDone, onBuild }: AssignSheetProps) {
  const onClientPage = !!client;
  const [source, setSource] = useState<Source>('library');
  const [libPrograms, setLibPrograms] = useState<Program[] | null>(program ? [program] : null);
  const [libError, setLibError] = useState<string | null>(null);
  const [libAttempt, setLibAttempt] = useState(0);
  const [programId, setProgramId] = useState('');
  const [otherClientId, setOtherClientId] = useState('');
  const [otherProgramId, setOtherProgramId] = useState('');
  const [clientId, setClientId] = useState(client?.id ?? '');
  const [start, setStart] = useState(today);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  // A past program of theirs ("Use again"), with its workouts
  const [reuseWorkouts, setReuseWorkouts] = useState<ClientWorkout[] | null>(null);
  const [reuseError, setReuseError] = useState<string | null>(null);

  const others = useCoachClients(open && source === 'client', client?.id ?? null);
  const otherPrograms = useClientPrograms(open && source === 'client' && otherClientId ? otherClientId : null);

  // Fresh every time it opens
  useEffect(() => {
    if (!open) return;
    setSource(reuse ? 'reuse' : 'library');
    setProgramId(program?.id ?? '');
    setOtherClientId('');
    setOtherProgramId('');
    setClientId(client?.id ?? '');
    setStart(defaultStart(clientPrograms, today));
    setPreview(null);
    setPreviewError(null);
    setError(null);
    setBusy(false);
    setReuseWorkouts(null);
    setReuseError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open || program || libPrograms) return;
    let live = true;
    setLibError(null);
    db.training
      .listPrograms()
      .then((list) => live && setLibPrograms([...list].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((err) => live && setLibError(trainingErrorMessage(err, "Couldn't load your programs.")));
    return () => {
      live = false;
    };
  }, [open, program, libPrograms, libAttempt]);

  useEffect(() => {
    if (!open || !reuse || reuseWorkouts) return;
    let live = true;
    setReuseError(null);
    db.training
      .listProgramWorkouts(reuse.id)
      .then((list) => live && setReuseWorkouts(list))
      .catch((err) => live && setReuseError(trainingErrorMessage(err, "Couldn't load that program's workouts.")));
    return () => {
      live = false;
    };
  }, [open, reuse, reuseWorkouts]);

  const chosenClient = client ?? clients.find((c) => c.id === clientId) ?? null;
  const firstName = chosenClient?.name.split(' ')[0] ?? 'the client';
  const chosenLib = (program ? [program] : libPrograms ?? []).find((p) => p.id === programId) ?? null;
  const chosenOther = otherPrograms.programs?.find((p) => p.program.id === otherProgramId) ?? null;

  /** A copy with new ids, made once per pick so the dry run and the save agree */
  const copy = useMemo((): ClientProgramInput | null => {
    if (source === 'reuse' && reuse && reuseWorkouts) {
      const c = copyProgram(reuse.content, reuseWorkouts, newUuid);
      return { name: reuse.name, notes: reuse.notes, start: '', content: c.content, workouts: c.workouts };
    }
    if (source === 'client' && chosenOther) {
      const c = copyProgram(chosenOther.program.content, chosenOther.workouts, newUuid);
      // Notes were written for the other client, so they stay with them
      return { name: chosenOther.program.name, notes: null, start: '', content: c.content, workouts: c.workouts };
    }
    return null;
  }, [source, reuse, reuseWorkouts, chosenOther]);

  const maxStart = addDays(today, 366);
  const validStart = start >= today && start <= maxStart;
  const ready =
    !!chosenClient && validStart && ((source === 'library' && !!chosenLib) || ((source === 'reuse' || source === 'client') && !!copy));

  // Ask the server what creating would do, whenever the choice changes
  useEffect(() => {
    if (!open || !ready || !chosenClient) {
      latest.current++;
      setPreview(null);
      setChecking(false);
      return;
    }
    const request = ++latest.current;
    setChecking(true);
    setPreviewError(null);
    const timer = setTimeout(() => {
      const ask: Promise<Preview> =
        source === 'library' && chosenLib
          ? db.training.assignPreview(chosenClient.id, chosenLib.id, start, today)
          : db.training.createClientProgramPreview(chosenClient.id, { ...(copy as ClientProgramInput), start }, today);
      ask
        .then((result) => request === latest.current && setPreview(result))
        .catch((err) => {
          if (request !== latest.current) return;
          setPreview(null);
          setPreviewError(trainingErrorMessage(err, "Couldn't check this. Try again."));
        })
        .finally(() => request === latest.current && setChecking(false));
    }, 150);
    return () => clearTimeout(timer);
  }, [open, ready, chosenClient, source, chosenLib, copy, start, today]);

  const follows = useMemo(() => {
    const before = (clientPrograms ?? [])
      .filter((p) => isLiveProgram(p) && p.end_date < start && p.end_date >= today)
      .sort((a, b) => (a.end_date < b.end_date ? 1 : -1))[0];
    return before?.name ?? null;
  }, [clientPrograms, start, today]);

  const create = async () => {
    if (!chosenClient) return;
    if (source === 'scratch') {
      onBuild?.(start);
      return;
    }
    if (!ready || !preview) return;
    setBusy(true);
    setError(null);
    try {
      if (source === 'library' && chosenLib) {
        const result = await db.training.assign(chosenClient.id, chosenLib.id, start, today);
        onDone({ clientProgramId: result.client_program_id, client: chosenClient, name: chosenLib.name });
      } else if (copy) {
        const result = await db.training.createClientProgram(chosenClient.id, { ...copy, start }, today);
        onDone({ clientProgramId: result.client_program_id, client: chosenClient, name: copy.name });
      }
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't create the program. Try again."));
      setBusy(false);
    }
  };

  const options: { value: Source; title: string; detail: string }[] = [
    ...(reuse
      ? [{ value: 'reuse' as const, title: `Use ${reuse.name} again`, detail: `A fresh copy of ${possessiveName(firstName)} program from ${shortSpan(reuse.start_date, reuse.end_date)}` }]
      : []),
    { value: 'library', title: 'From your library', detail: 'Pick one of your programs' },
    { value: 'client', title: "Copy another client's program", detail: 'Pick a client, then one of their programs' },
    { value: 'scratch', title: 'Build from scratch', detail: 'Start empty and add workouts as you go' },
  ];

  const pillLabel = busy ? 'Creating…' : source === 'scratch' ? 'Continue' : onClientPage ? 'Create program' : 'Assign';
  const pillDisabled = busy || !chosenClient || (source === 'scratch' ? !validStart : !ready || !preview || checking);

  return (
    <DialogFrame
      open={open}
      title={onClientPage ? `New program for ${firstName}` : `Assign ${program?.name ?? 'a program'}`}
      subtitle={onClientPage ? `Whatever you start from, ${firstName} gets their own copy.` : 'The client gets their own copy, so your library stays as it is.'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <TextButton onPress={onClose} disabled={busy}>
            Cancel
          </TextButton>
          <PillButton onPress={create} disabled={pillDisabled}>
            {pillLabel}
          </PillButton>
        </>
      }
    >
      <div className="space-y-5 pb-1">
        {!onClientPage && (
          <SelectBox id="assign-client" label="Client" value={clientId} onChange={(e) => setClientId(e.target.value)} disabled={busy}>
            <option value="">{clients.length ? 'Choose a client' : 'No clients yet'}</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectBox>
        )}

        {onClientPage && (
          <div>
            <FieldLabel>Start from</FieldLabel>
            <div className="rounded-[14px] border border-line divide-y divide-line-divider" role="radiogroup" aria-label="Start from">
              {options.map((o) => {
                const on = source === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={busy}
                    onClick={() => setSource(o.value)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-paper-inset/60 first:rounded-t-[14px] last:rounded-b-[14px] transition-colors duration-150"
                  >
                    <span
                      className={`w-[18px] h-[18px] shrink-0 rounded-full transition-all duration-150 ${on ? 'border-[5px] border-ink' : 'border-[1.5px] border-line-strong'}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-ink">{o.title}</span>
                      <span className="block text-xs text-ink-muted">{o.detail}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* What to copy */}
        {source === 'library' && (
          <div>
            <FieldLabel>Program</FieldLabel>
            {program ? (
              <ProgramRows
                rows={[{ id: program.id, name: program.name, meta: libraryMeta(program) }]}
                value={program.id}
                onPick={() => undefined}
              />
            ) : libError ? (
              <LoadError
                message={libError}
                onRetry={() => {
                  setLibPrograms(null);
                  setLibAttempt((n) => n + 1);
                }}
              />
            ) : !libPrograms ? (
              <ListSkeleton rows={3} />
            ) : libPrograms.length === 0 ? (
              <p className="text-[13px] text-ink-muted">Your library has no programs yet. Build one under Library, or build this one from scratch.</p>
            ) : (
              <ProgramRows
                rows={libPrograms.map((p) => ({ id: p.id, name: p.name, meta: libraryMeta(p) }))}
                value={programId}
                onPick={setProgramId}
              />
            )}
          </div>
        )}

        {source === 'client' && (
          <div className="space-y-3">
            {others.error ? (
              <LoadError message={others.error} onRetry={others.retry} />
            ) : !others.clients ? (
              <Skeleton className="h-10 w-full rounded-[10px]" />
            ) : others.clients.length === 0 ? (
              <p className="text-[13px] text-ink-muted">None of your other clients has a program yet.</p>
            ) : (
              <SelectBox
                id="copy-client"
                label="Client"
                value={otherClientId}
                onChange={(e) => {
                  setOtherClientId(e.target.value);
                  setOtherProgramId('');
                }}
                disabled={busy}
              >
                <option value="">Choose a client</option>
                {others.clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({plural(c.programs, 'program')})
                  </option>
                ))}
              </SelectBox>
            )}
            {otherClientId && (
              <div>
                <FieldLabel>Program</FieldLabel>
                {otherPrograms.error ? (
                  <LoadError message={otherPrograms.error} onRetry={otherPrograms.retry} />
                ) : !otherPrograms.programs ? (
                  <ListSkeleton rows={2} />
                ) : otherPrograms.programs.length === 0 ? (
                  <p className="text-[13px] text-ink-muted">They have no programs to copy.</p>
                ) : (
                  <ProgramRows
                    rows={otherPrograms.programs.map((p) => ({ id: p.program.id, name: p.program.name, meta: programMeta(p) }))}
                    value={otherProgramId}
                    onPick={setOtherProgramId}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {source === 'reuse' && reuseError && <LoadError message={reuseError} onRetry={() => setReuseWorkouts(null)} />}

        {/* When */}
        <div>
          <FieldLabel htmlFor="new-program-start">Starts</FieldLabel>
          <DateField id="new-program-start" value={start} onChange={setStart} min={today} max={maxStart} today={today} disabled={busy} />
        </div>

        {/* What will happen */}
        <div aria-live="polite" className="min-h-[40px]">
          {source === 'scratch' ? (
            <p className="text-[13px] text-ink-soft leading-relaxed">
              Next you build it: phases, workouts, cardio and habits. Nothing is saved until you create it.
            </p>
          ) : previewError ? (
            <ErrorLine>{previewError}</ErrorLine>
          ) : preview ? (
            <p className={`text-[13px] text-ink-soft leading-relaxed transition-opacity duration-150 ${checking ? 'opacity-60' : ''}`}>
              {newProgramSentence(preview, { start, firstName, follows: onClientPage ? follows : null })}
            </p>
          ) : checking ? (
            <div className="space-y-1.5" aria-label="Checking">
              <Skeleton className="h-3.5 w-4/5 rounded" />
              <Skeleton className="h-3.5 w-1/2 rounded" />
            </div>
          ) : null}
        </div>

        <ErrorLine>{error}</ErrorLine>
      </div>
    </DialogFrame>
  );
}

const possessiveName = (name: string) => `${name}'s`;

/** "12 weeks · 4 workouts" */
const libraryMeta = (p: Program): string => `${plural(programWeeks(p.content), 'week')} · ${plural(distinctWorkouts(p.content), 'workout')}`;

/** A short list to pick one program from: the chosen row is tinted with a tick */
function ProgramRows({ rows, value, onPick }: { rows: { id: string; name: string; meta: string }[]; value: string; onPick: (id: string) => void }) {
  return (
    <div className="rounded-[14px] border border-line divide-y divide-line-divider max-h-[232px] overflow-y-auto" role="radiogroup" aria-label="Program">
      {rows.map((r) => {
        const on = r.id === value;
        return (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(r.id)}
            className={`w-full min-h-[48px] flex items-center gap-3 px-4 py-2 text-left transition-colors duration-150 first:rounded-t-[14px] last:rounded-b-[14px] ${
              on ? 'bg-paper' : 'hover:bg-paper-inset/60'
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-ink truncate">{r.name}</span>
              <span className="block text-xs text-ink-muted tabular-nums">{r.meta}</span>
            </span>
            {on && (
              <svg className="w-4 h-4 text-ink shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            )}
          </button>
        );
      })}
    </div>
  );
}
