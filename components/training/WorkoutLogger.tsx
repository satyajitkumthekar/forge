/**
 * WorkoutLogger - the client's full-screen workout: the coach's instruction,
 * then one card per exercise (note, tempo, targets, last time's numbers) with
 * a row per set. Each tick saves that set on the spot; a failed save says so
 * on the row and nothing is held back to retry later.
 *
 * A future workout opens as a preview ("Do it today" moves it). A past one
 * that was never started offers the same, or logging it on its own day.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import StatePill from '@/components/training/StatePill';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import type { LoggedSet, SetTarget, TrainingSession, WorkoutBlock } from '@/types/training';
import Portal from './Portal';
import {
  blockSummary,
  dayShort,
  formatKg,
  formatSet,
  lastTimeFor,
  newBests,
  parseDecimal,
  parseWhole,
  plural,
  relativeDay,
  repsText,
  resolveSetEntry,
  sessionState,
  tempoCode,
  tempoWords,
  trainingErrorMessage,
  unloggedSetCount,
  type NewBest,
} from '@/utils/training';

interface WorkoutLoggerProps {
  sessionId: string;
  /** Shown straight away while the latest copy loads */
  initial?: TrainingSession | null;
  today: string;
  /** changed: something was saved, so the calendar should refresh */
  onClose: (changed: boolean) => void;
}

type Typed = { reps: string; kg: string; seconds: string };
const EMPTY: Typed = { reps: '', kg: '', seconds: '' };
const MAX_SET_ROWS = 50;

const rowKey = (blockKey: string, index: number) => `${blockKey}:${index}`;

const toTyped = (set: LoggedSet): Typed => ({
  reps: set.reps != null ? String(set.reps) : '',
  kg: set.weight_kg != null ? formatKg(Number(set.weight_kg)) : '',
  seconds: set.seconds != null ? String(set.seconds) : '',
});

/** Whether the boxes still say exactly what was saved */
function matchesLogged(kind: WorkoutBlock['kind'], typed: Typed, set: LoggedSet): boolean {
  if (kind === 'time') return parseWhole(typed.seconds) === set.seconds;
  const repsSame = parseWhole(typed.reps) === set.reps;
  if (kind === 'reps') return repsSame;
  const kg = typed.kg.trim() === '' ? null : parseDecimal(typed.kg);
  return repsSame && kg === (set.weight_kg == null ? null : Number(set.weight_kg));
}

const hasTyped = (t: Typed | undefined) => !!t && (t.reps.trim() !== '' || t.kg.trim() !== '' || t.seconds.trim() !== '');

interface Summary {
  sets: number;
  exercises: number;
  minutes: number | null;
  bests: NewBest[];
}

export default function WorkoutLogger({ sessionId, initial, today, onClose }: WorkoutLoggerProps) {
  const [session, setSession] = useState<TrainingSession | null>(initial ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Record<string, number>>({});
  const [howTo, setHowTo] = useState<Record<string, string>>({});
  const [openHowTo, setOpenHowTo] = useState<Set<string>>(new Set());
  const [pastChoice, setPastChoice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'finish' | 'close' | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const changed = useRef(false);

  const seedTyped = (s: TrainingSession) => {
    const next: Record<string, Typed> = {};
    for (const set of s.sets) next[rowKey(set.block_key, set.set_index)] = toTyped(set);
    setTyped(next);
  };

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const fresh = await db.training.getSession(sessionId);
      if (!fresh) {
        setLoadError('This workout is no longer on your calendar.');
        return;
      }
      setSession(fresh);
      seedTyped(fresh);
    } catch (err) {
      setLoadError(trainingErrorMessage(err, "Couldn't open this workout."));
    }
  }, [sessionId]);

  useEffect(() => {
    if (initial) seedTyped(initial);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  // The library's how-to text for each exercise (nice to have: no message if it fails)
  useEffect(() => {
    if (!session) return;
    const ids = Array.from(new Set(session.blocks.map((b) => b.exercise_id)));
    db.training
      .exerciseNotes(ids)
      .then((rows) => {
        const map: Record<string, string> = {};
        for (const row of rows) if (row.instructions) map[row.id] = row.instructions;
        setHowTo(map);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  const logged = useMemo(() => {
    const map = new Map<string, LoggedSet>();
    for (const set of session?.sets ?? []) map.set(rowKey(set.block_key, set.set_index), set);
    return map;
  }, [session]);

  if (!session) {
    return (
      <Shell title="Workout" onBack={() => onClose(false)}>
        {loadError ? (
          <div className="text-center py-16">
            <p className="text-sm text-ink">{loadError}</p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={load}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full rounded-card" />
            <Skeleton className="h-48 w-full rounded-card" />
            <Skeleton className="h-48 w-full rounded-card" />
          </div>
        )}
      </Shell>
    );
  }

  const state = sessionState(session, today);
  const isFuture = session.session_date > today;
  const isRemoved = session.status === 'removed';
  const readOnly = isFuture || isRemoved;
  const neverStarted = session.status === 'planned' && session.sets.length === 0;
  const showPastChoice = !readOnly && neverStarted && session.session_date < today && !pastChoice;

  const rowCount = (block: WorkoutBlock) => {
    const loggedMax = session.sets
      .filter((s) => s.block_key === block.key)
      .reduce((m, s) => Math.max(m, s.set_index + 1), 0);
    return Math.min(MAX_SET_ROWS, Math.max(block.sets.length + (extra[block.key] ?? 0), loggedMax));
  };

  const targetFor = (block: WorkoutBlock, index: number): SetTarget | undefined =>
    block.sets[index] ?? block.sets[block.sets.length - 1];

  const unsavedCount = (() => {
    let n = 0;
    for (const block of session.blocks) {
      for (let i = 0; i < rowCount(block); i++) {
        const key = rowKey(block.key, i);
        const set = logged.get(key);
        const t = typed[key];
        if (set ? t && !matchesLogged(block.kind, t, set) : hasTyped(t)) n++;
      }
    }
    return n;
  })();

  const setRowError = (key: string, message: string | null) =>
    setRowErrors((prev) => {
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });

  const markSaving = (key: string, on: boolean) =>
    setSaving((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const failMessage = (err: unknown, setNumber: number) => {
    const message = trainingErrorMessage(err, '');
    if (!message || message.startsWith("Couldn't reach")) return `Couldn't save set ${setNumber}. Check your connection and tap again.`;
    return message;
  };

  const tick = async (block: WorkoutBlock, index: number) => {
    const key = rowKey(block.key, index);
    if (saving.has(key) || readOnly) return;
    const existing = logged.get(key);
    const current = typed[key] ?? EMPTY;

    // A ticked set with unchanged numbers: untick it (the numbers stay in the boxes)
    if (existing && matchesLogged(block.kind, current, existing)) {
      markSaving(key, true);
      setRowError(key, null);
      try {
        await db.training.clearSet(session.id, block.key, index);
        changed.current = true;
        setSession((s) => {
          if (!s) return s;
          const sets = s.sets.filter((x) => !(x.block_key === block.key && x.set_index === index));
          return { ...s, sets, status: sets.length === 0 && s.status === 'done' ? 'planned' : s.status, started_at: sets.length === 0 ? null : s.started_at };
        });
      } catch (err) {
        setRowError(key, failMessage(err, index + 1));
      } finally {
        markSaving(key, false);
      }
      return;
    }

    const resolved = resolveSetEntry(block.kind, targetFor(block, index), current);
    if (!resolved.ok) {
      setRowError(key, resolved.error);
      return;
    }
    markSaving(key, true);
    setRowError(key, null);
    try {
      const saved = await db.training.logSet(session.id, block.key, index, resolved.set, today);
      changed.current = true;
      setTyped((prev) => ({ ...prev, [key]: toTyped(saved) }));
      setSession((s) => {
        if (!s) return s;
        const sets = s.sets.filter((x) => !(x.block_key === block.key && x.set_index === index));
        sets.push(saved);
        return { ...s, sets, started_at: s.started_at ?? new Date().toISOString() };
      });
      setPastChoice(true);
    } catch (err) {
      setRowError(key, failMessage(err, index + 1));
    } finally {
      markSaving(key, false);
    }
  };

  const moveToToday = async () => {
    setBusy(true);
    try {
      await db.training.moveSession(session.id, today, today);
      changed.current = true;
      setSession({ ...session, session_date: today });
      setPastChoice(true);
      toast.success(`${session.name} moved to today`);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't move it. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await db.training.restoreSession(session.id);
      changed.current = true;
      setSession({ ...session, status: 'planned', removed_by_client: false });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't restore it. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    setConfirm(null);
    setBusy(true);
    try {
      await db.training.finishSession(session.id);
      changed.current = true;
      const now = new Date();
      const started = session.started_at ? new Date(session.started_at) : null;
      const minutes = started ? Math.round((now.getTime() - started.getTime()) / 60000) : null;
      setSummary({
        sets: session.sets.length,
        exercises: new Set(session.sets.map((s) => s.block_key)).size,
        minutes: minutes != null && minutes >= 1 && minutes <= 300 ? minutes : null,
        bests: newBests(session),
      });
      setSession({ ...session, status: 'done', completed_at: session.completed_at ?? now.toISOString() });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't finish the workout. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const requestClose = () => {
    if (unsavedCount > 0 && !readOnly) setConfirm('close');
    else onClose(changed.current);
  };

  if (summary) {
    return (
      <Shell title={session.name} subtitle={relativeDay(session.session_date, today)} onBack={() => onClose(true)}>
        <div className="text-center pt-10 pb-6 animate-entry-in">
          <div className="mx-auto h-16 w-16 rounded-full bg-accent-500 text-white flex items-center justify-center shadow-card">
            <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-tight text-ink">Workout done</h2>
          <p className="mt-1 text-sm text-ink-muted tabular-nums">
            {plural(summary.sets, 'set')} · {plural(summary.exercises, 'exercise')}
            {summary.minutes ? ` · ${summary.minutes} min` : ''}
          </p>
        </div>
        {summary.bests.length > 0 && (
          <Card className="p-4 animate-entry-in">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-accent-700 mb-2">
              {summary.bests.length === 1 ? 'New best' : 'New bests'}
            </div>
            <div className="space-y-1.5">
              {summary.bests.map((best) => (
                <div key={best.name} className="flex items-baseline justify-between gap-3">
                  <span className="text-sm text-ink">{best.name}</span>
                  <span className="text-sm font-semibold text-ink tabular-nums">{formatSet(best.kind, best.set)}</span>
                </div>
              ))}
            </div>
          </Card>
        )}
        <div className="pt-6">
          <Button fullWidth onClick={() => onClose(true)}>
            Done
          </Button>
        </div>
      </Shell>
    );
  }

  const loggedCount = session.sets.length;
  const notTicked = unloggedSetCount(session);

  return (
    <Shell
      title={session.name}
      subtitle={relativeDay(session.session_date, today) === 'Today' ? 'Today' : dayShort(session.session_date)}
      right={<StatePill state={state} label={isRemoved && !session.removed_by_client ? 'Removed by coach' : undefined} />}
      onBack={requestClose}
      footer={
        isRemoved ? (
          <Button fullWidth onClick={restore} disabled={busy}>
            {busy ? 'Restoring…' : 'Restore workout'}
          </Button>
        ) : isFuture ? (
          neverStarted ? (
            <Button fullWidth onClick={moveToToday} disabled={busy}>
              {busy ? 'Moving…' : 'Do it today'}
            </Button>
          ) : null
        ) : session.status === 'done' ? (
          <Button fullWidth variant="secondary" onClick={requestClose}>
            Close
          </Button>
        ) : (
          <div className="w-full">
            <Button fullWidth onClick={() => (notTicked > 0 ? setConfirm('finish') : finish())} disabled={busy || loggedCount === 0}>
              {busy ? 'Finishing…' : 'Finish workout'}
            </Button>
            {loggedCount === 0 && <p className="text-[11px] text-ink-muted text-center mt-1.5">Tick a set to start. Each tick saves straight away.</p>}
          </div>
        )
      }
    >
      <div className="space-y-3">
        {isFuture && (
          <Banner>
            This workout is planned for {dayShort(session.session_date)}. You can look through it now; to log it today, tap Do it today.
          </Banner>
        )}
        {isRemoved && (
          <Banner>{session.removed_by_client ? 'You removed this workout.' : 'Your coach removed this workout.'} Restore it to log it.</Banner>
        )}
        {showPastChoice && (
          <Banner>
            <div>This was planned for {dayShort(session.session_date)}.</div>
            <div className="flex flex-wrap gap-2 mt-2.5">
              <Button size="sm" onClick={moveToToday} disabled={busy}>
                Do it today
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setPastChoice(true)} disabled={busy}>
                Log it on {dayShort(session.session_date)}
              </Button>
            </div>
          </Banner>
        )}
        {session.status === 'done' && session.completed_at && (
          <div className="text-xs text-ink-muted text-center">Finished. You can still fix a number: change it and tap its tick.</div>
        )}

        {session.instructions && (
          <Card className="p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1">From your coach</div>
            <p className="text-sm text-ink-soft whitespace-pre-line break-words">{session.instructions}</p>
          </Card>
        )}

        {session.blocks.map((block, blockIndex) => {
          const history = session.history[block.exercise_id];
          const count = rowCount(block);
          const how = howTo[block.exercise_id];
          const howOpen = openHowTo.has(block.key);
          return (
            <Card key={block.key} className="p-4 animate-entry-in">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 h-6 w-6 shrink-0 rounded-full bg-paper-inset border border-line text-[11px] font-semibold text-ink-soft flex items-center justify-center tabular-nums">
                  {blockIndex + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-semibold tracking-tight text-ink break-words">{block.name}</h3>
                  <div className="text-xs text-ink-muted mt-0.5 tabular-nums">{blockSummary(block)}</div>
                  {!history?.last && <div className="text-[11px] text-ink-faint mt-0.5">First time</div>}
                </div>
              </div>

              {(block.tempo || block.notes || how) && (
                <div className="mt-3 space-y-2 pl-9">
                  {block.tempo && (
                    <div className="text-xs text-ink-soft">
                      <span className="inline-block rounded-full bg-paper-inset border border-line px-2 py-0.5 text-[11px] font-semibold text-ink tabular-nums mr-1.5">
                        Tempo {tempoCode(block.tempo)}
                      </span>
                      <span>{tempoWords(block.tempo)}</span>
                    </div>
                  )}
                  {block.notes && (
                    <p className="text-xs text-ink-soft whitespace-pre-line break-words">
                      <span className="font-semibold text-ink">Note: </span>
                      {block.notes}
                    </p>
                  )}
                  {how && (
                    <div>
                      <button
                        onClick={() =>
                          setOpenHowTo((prev) => {
                            const next = new Set(prev);
                            if (next.has(block.key)) next.delete(block.key);
                            else next.add(block.key);
                            return next;
                          })
                        }
                        className="text-xs font-medium text-ink-soft underline underline-offset-2 decoration-line-strong hover:text-ink"
                        aria-expanded={howOpen}
                      >
                        {howOpen ? 'Hide how to do it' : 'How to do it'}
                      </button>
                      {howOpen && <p className="mt-1 text-xs text-ink-soft whitespace-pre-line break-words animate-fade-in">{how}</p>}
                    </div>
                  )}
                </div>
              )}

              {/* Set table */}
              <div className="mt-3">
                <div className={`grid ${gridCols(block.kind)} gap-2 px-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-ink-faint`}>
                  <span>Set</span>
                  <span>Last</span>
                  {block.kind === 'weight_reps' && <span className="text-center">kg</span>}
                  {block.kind !== 'time' && <span className="text-center">Reps</span>}
                  {block.kind === 'time' && <span className="text-center">Seconds</span>}
                  <span className="sr-only">Done</span>
                </div>
                <div className="space-y-1">
                  {Array.from({ length: count }, (_, i) => {
                    const key = rowKey(block.key, i);
                    const set = logged.get(key);
                    const t = typed[key] ?? EMPTY;
                    const dirty = !!set && !matchesLogged(block.kind, t, set);
                    const last = lastTimeFor(history?.last, i);
                    const target = targetFor(block, i);
                    return (
                      <SetRow
                        key={key}
                        kind={block.kind}
                        index={i}
                        isExtra={i >= block.sets.length}
                        target={target}
                        last={last ? formatSet(block.kind, last) : null}
                        typed={t}
                        logged={!!set}
                        dirty={dirty}
                        saving={saving.has(key)}
                        error={rowErrors[key] ?? null}
                        disabled={readOnly}
                        onChange={(patch) => {
                          setTyped((prev) => ({ ...prev, [key]: { ...(prev[key] ?? EMPTY), ...patch } }));
                          if (rowErrors[key]) setRowError(key, null);
                        }}
                        onTick={() => tick(block, i)}
                      />
                    );
                  })}
                </div>
                {!readOnly && count < MAX_SET_ROWS && (
                  <button
                    onClick={() => setExtra((prev) => ({ ...prev, [block.key]: count + 1 - block.sets.length }))}
                    className="mt-2 min-h-[36px] px-2 -ml-1 text-xs font-medium text-ink-soft hover:text-ink rounded-ctrl hover:bg-paper-inset transition duration-150"
                  >
                    + Add set
                  </button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <ConfirmDialog
        open={confirm === 'finish'}
        title={`${plural(notTicked, 'set')} not ticked`}
        message="Finish anyway? Only the ticked sets are saved."
        confirmLabel="Finish"
        cancelLabel="Keep going"
        onConfirm={finish}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'close'}
        title="Some numbers aren't saved"
        message={`${plural(unsavedCount, 'set')} ${unsavedCount === 1 ? 'has' : 'have'} numbers that aren't ticked. A set only saves when you tap its tick.`}
        confirmLabel="Close anyway"
        cancelLabel="Keep logging"
        destructive
        onConfirm={() => onClose(changed.current)}
        onCancel={() => setConfirm(null)}
      />
    </Shell>
  );
}

// ============================================
// PIECES
// ============================================

const gridCols = (kind: WorkoutBlock['kind']) =>
  kind === 'weight_reps'
    ? 'grid-cols-[28px_minmax(0,1fr)_72px_64px_44px]'
    : 'grid-cols-[28px_minmax(0,1fr)_96px_44px]';

function Shell({
  title,
  subtitle,
  right,
  onBack,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  onBack: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
        <div className="bg-paper-raised/85 backdrop-blur-md border-b border-line/70 px-4 py-2" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))' }}>
          <div className="max-w-2xl mx-auto flex items-center gap-2">
            <button
              onClick={onBack}
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              aria-label="Close workout"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-sm font-semibold tracking-tight text-ink truncate">{title}</h1>
              {subtitle && <div className="text-[11px] text-ink-muted">{subtitle}</div>}
            </div>
            {right}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="max-w-2xl mx-auto pb-8">{children}</div>
        </div>
        {footer && (
          <div className="bg-paper-raised/85 backdrop-blur-md border-t border-line" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
            <div className="max-w-2xl mx-auto px-4 py-3">{footer}</div>
          </div>
        )}
      </div>
    </Portal>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return <div className="rounded-card border border-line bg-paper-inset px-4 py-3 text-sm text-ink-soft">{children}</div>;
}

interface SetRowProps {
  kind: WorkoutBlock['kind'];
  index: number;
  isExtra: boolean;
  target: SetTarget | undefined;
  last: string | null;
  typed: Typed;
  logged: boolean;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  disabled: boolean;
  onChange: (patch: Partial<Typed>) => void;
  onTick: () => void;
}

function SetRow({ kind, index, isExtra, target, last, typed, logged, dirty, saving, error, disabled, onChange, onTick }: SetRowProps) {
  const repsHint = target ? repsText(target) ?? 'reps' : 'reps';
  const kgHint = target?.weight_kg != null ? formatKg(target.weight_kg) : 'kg';
  const secondsHint = target?.seconds != null ? String(target.seconds) : 'sec';
  const box = `w-full h-10 px-1 text-base text-center tabular-nums rounded-ctrl border bg-paper-raised text-ink font-medium placeholder:text-ink-faint placeholder:font-normal focus:outline-none focus:ring-1 focus:ring-ink-muted transition duration-150 disabled:bg-paper-inset disabled:text-ink-muted ${
    error ? 'border-danger' : 'border-line-strong'
  }`;
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      onTick();
    }
  };

  return (
    <div>
      <div
        className={`grid ${gridCols(kind)} gap-2 items-center rounded-ctrl px-1 py-1 transition-colors duration-150 ${
          logged && !dirty ? 'bg-accent-50' : ''
        }`}
      >
        <span className={`text-xs font-semibold tabular-nums ${isExtra ? 'text-ink-muted' : 'text-ink-soft'}`}>{index + 1}</span>
        <span className="text-xs text-ink-muted tabular-nums truncate" title={last ?? undefined}>
          {last ?? '–'}
        </span>
        {kind === 'weight_reps' && (
          <input
            className={box}
            inputMode="decimal"
            enterKeyHint="next"
            placeholder={kgHint}
            value={typed.kg}
            disabled={disabled}
            onChange={(e) => onChange({ kg: e.target.value })}
            aria-label={`Set ${index + 1} weight in kg`}
          />
        )}
        {kind !== 'time' ? (
          <input
            className={box}
            inputMode="numeric"
            enterKeyHint="done"
            placeholder={repsHint}
            value={typed.reps}
            disabled={disabled}
            onChange={(e) => onChange({ reps: e.target.value })}
            onKeyDown={onEnter}
            aria-label={`Set ${index + 1} reps`}
          />
        ) : (
          <input
            className={box}
            inputMode="numeric"
            enterKeyHint="done"
            placeholder={secondsHint}
            value={typed.seconds}
            disabled={disabled}
            onChange={(e) => onChange({ seconds: e.target.value })}
            onKeyDown={onEnter}
            aria-label={`Set ${index + 1} seconds`}
          />
        )}
        <button
          onClick={onTick}
          disabled={disabled || saving}
          aria-label={logged ? (dirty ? `Save the change to set ${index + 1}` : `Untick set ${index + 1}`) : `Tick set ${index + 1}`}
          aria-pressed={logged && !dirty}
          className="h-11 w-11 flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ink-muted disabled:cursor-not-allowed"
        >
          <span
            className={`h-8 w-8 rounded-full flex items-center justify-center transition duration-150 ease-spring active:scale-[0.92] ${
              saving
                ? 'border-2 border-line-strong'
                : logged && !dirty
                  ? 'bg-accent-500 text-white'
                  : dirty
                    ? 'border-2 border-accent-500 text-accent-600'
                    : error
                      ? 'border-2 border-danger text-danger'
                      : disabled
                        ? 'border-2 border-line'
                        : 'border-2 border-line-strong text-ink-faint hover:border-ink-muted'
            }`}
          >
            {saving ? (
              <svg className="animate-spin h-4 w-4 text-ink-muted" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
            ) : (logged || dirty) ? (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
              </svg>
            ) : null}
          </span>
        </button>
      </div>
      {error && (
        <p className="px-1 pt-0.5 pb-1 text-[11px] text-danger" role="alert">
          {error}
        </p>
      )}
      {dirty && !error && <p className="px-1 pt-0.5 pb-1 text-[11px] text-accent-700">Changed. Tap the tick to save.</p>}
    </div>
  );
}
