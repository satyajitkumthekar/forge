/**
 * CoachTable - the weekly grid: one row per client with their targets (and,
 * faintly above, their maintenance), the week's averages, how far they ran
 * from maintenance, their weight and each
 * day's food pills with its training words (trained, missed, planned,
 * cardio). Opening a row shows, on top, Cookbook and Training, the
 * weight with a small trend line and Table | Log; then two bands of seven
 * day columns: Food, and under it Training (workouts with their sets,
 * cardio and habits), lined up day by day.
 * Exercise names open that exercise's progress in a pop-up.
 * Expansion, view mode and the loaded data live in the parent and arrive as
 * props; actions go back through the on* callbacks.
 */

import React, { useState } from 'react';
import { format, addDays } from 'date-fns';
import type { CoachAnalyticsRow, FoodEntry, MacroVisibility } from '@/types';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import SegmentedControl from '@/components/admin/SegmentedControl';
import DayTimeline from '@/components/admin/DayTimeline';
import { ClientWeights } from '@/lib/weight-unit';
import WeightCell from '@/components/admin/WeightCell';
import WeightStrip from '@/components/admin/WeightStrip';
import type { WeightTrend } from '@/lib/db-weight';
import { weighInOn } from '@/utils/weight';
import { getCaloriesColor, getProteinColor, getDeficitDisplay } from '@/components/admin/helpers';
import TrainingDayBlock, { hasTrainingDay } from '@/components/training/admin/TrainingDayBlock';
import ExerciseProgressDialog from '@/components/training/admin/ExerciseProgressDialog';
import type { TrainingProgress, TrainingRange } from '@/types/training';
import { cardioTargetOn, programOn } from '@/utils/training';
import { habitsDueOn } from '@/utils/training-habits';
import { appToday } from '@/utils/date';

/** Training words under a day: trained, missed or planned, and cardio when ticked */
export interface TrainingDayMarker {
  word: 'trained' | 'missed' | 'planned' | null;
  cardio: boolean;
}

/** One open row's training: the week it was loaded for, and null if it didn't load */
export interface RowTraining {
  week: string;
  range: TrainingRange | null;
}

interface CoachTableProps {
  users: CoachAnalyticsRow[];
  weekStart: Date;
  expandedRows: Set<string>;
  loadingExpanded: Set<string>;
  expandedRowsData: Map<string, Record<string, FoodEntry[]>>;
  expandedRowViewMode: Map<string, 'table' | 'log'>;
  onToggleExpand: (userId: string) => void;
  onUpdateViewMode: (userId: string, mode: 'table' | 'log') => void;
  /** Client timezone lookup: timelines show log times in the client's clock */
  getTimezone?: (userId: string) => string | null | undefined;
  /** Client number-switch lookup: the day view shows the optional numbers only for
   *  a client who is shown them. The weekly grid stays calories and protein. */
  getMacroVisibility?: (userId: string) => MacroVisibility;
  /** Opens the cookbook (PDF) panel for a client */
  onOpenCookbook?: (userId: string, email: string) => void;
  /** Weigh-ins by client: their latest, and every weigh-in since the date loaded */
  weightTrends?: Map<string, WeightTrend>;
  weightLoading?: boolean;
  weightFailed?: boolean;
  onRetryWeight?: () => void;
  /** Training words for a day cell, shown even on days with no food */
  getTrainingMarker?: (userId: string, dateStr: string) => TrainingDayMarker | null;
  /** Each open row's training, tagged with the week it was loaded for */
  trainingData?: Map<string, RowTraining>;
  /** Each open row's progress: the workouts before the ones shown, so a done
   *  workout lists its last three per exercise. null: it didn't load. */
  trainingProgress?: Map<string, TrainingProgress | null>;
  /** Opens one client's training page */
  onOpenTraining?: (userId: string, email: string) => void;
  /** Loads an open row's training again after a failure */
  onRetryTraining?: (userId: string) => void;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Client, Target, Wk avg, Daily ±, Week ±, Weight and the seven days */
const COLUMNS = 13;

const th = 'h-[38px] px-2 text-xs font-normal text-ink-muted whitespace-nowrap';

const number = (n: number) => Math.round(Number(n) || 0).toLocaleString('en-US');

/** The small faint line above a number (maintenance, above the target). The
 *  other number columns keep an empty one, so every number stays on one line. */
const lead = 'block text-[11px] leading-[1.4]';
const blankLead = (
  <span className={lead} aria-hidden>
    {'\u00A0'}
  </span>
);

/** "−72", "+80", "0": how far from maintenance (the colour says which way is good) */
const signed = (n: number) => {
  const v = Math.round(Number(n) || 0);
  return v === 0 ? '0' : `${v < 0 ? '−' : '+'}${Math.abs(v).toLocaleString('en-US')}`;
};

const firstName = (fullName: string | null) => fullName?.trim().split(/\s+/)[0] || null;

const wordColor: Record<NonNullable<TrainingDayMarker['word']>, string> = {
  trained: 'text-ink',
  missed: 'text-warn-text',
  planned: 'text-ink-muted',
};

function BookIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
      <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" />
    </svg>
  );
}

function DumbbellIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11" />
    </svg>
  );
}

/**
 * The seven day columns of an open row are about 200px each, wide enough
 * that food and exercise names rarely wrap, so the row stays short. They
 * scroll sideways inside the row; the buttons above them stay put.
 */
const DAYS_MIN_WIDTH = 1500;

/** "Food" and "Training": a small label with a hairline running to the edge */
function BandLabel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex items-center gap-2.5 mt-3 ${className}`}>
      <span className="text-[13px] font-semibold text-ink">{children}</span>
      <span className="flex-1 h-px bg-line" aria-hidden />
    </div>
  );
}

function OpenRowSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the week">
      <div className="flex items-center gap-5 h-11">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-64" />
      </div>
      <div className="grid grid-cols-7 gap-3.5 mt-1">
        {DAY_NAMES.map((d) => (
          <div key={d} className="pt-2.5 border-t border-line">
            <Skeleton className="h-3.5 w-12" />
            <div className="flex gap-1 mt-2">
              <Skeleton className="h-[22px] w-12 rounded-full" />
              <Skeleton className="h-[22px] w-10 rounded-full" />
            </div>
            <Skeleton className="h-3 w-full mt-3" />
            <Skeleton className="h-2.5 w-14 mt-1.5" />
            <Skeleton className="h-3 w-4/5 mt-3" />
            <Skeleton className="h-2.5 w-14 mt-1.5" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CoachTable({
  users,
  weekStart,
  expandedRows,
  loadingExpanded,
  expandedRowsData,
  expandedRowViewMode,
  onToggleExpand,
  onUpdateViewMode,
  getTimezone,
  getMacroVisibility,
  onOpenCookbook,
  weightTrends,
  weightLoading = false,
  weightFailed = false,
  onRetryWeight,
  getTrainingMarker,
  trainingData,
  trainingProgress,
  onOpenTraining,
  onRetryTraining,
}: CoachTableProps) {
  const today = appToday();
  const weekKey = format(weekStart, 'yyyy-MM-dd');
  const days = DAY_NAMES.map((name, idx) => {
    const date = addDays(weekStart, idx);
    return { name, date, key: format(date, 'yyyy-MM-dd') };
  });
  const [exercise, setExercise] = useState<{ userId: string; exerciseId: string; name: string } | null>(null);

  /** An open row's training for the week on screen (an older week's load never shows) */
  const rowTraining = (userId: string): RowTraining | null => {
    const entry = trainingData?.get(userId);
    return entry && entry.week === weekKey ? entry : null;
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b border-line text-left">
            <th className={`${th} pl-4 sticky left-0 bg-paper-raised z-10 scroll-edge-r`}>Client</th>
            <th className={th}>Target</th>
            <th className={th}>Wk avg</th>
            <th className={th} title="The average day against maintenance">
              Daily ±
            </th>
            <th className={th} title="The week against maintenance, over the days logged">
              Week ±
            </th>
            <th className={th}>Weight</th>
            {days.map((d) => (
              <th key={d.key} className={`${th} text-center ${d.key === today ? 'text-ink font-medium' : ''}`}>
                {d.name} {format(d.date, 'd')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {users.map((user, rowIdx) => {
            const daily = getDeficitDisplay(user.daily_deficit, user.target_calories, user.maintenance_calories);
            const weekly = getDeficitDisplay(user.weekly_deficit, user.target_calories, user.maintenance_calories);
            const isExpanded = expandedRows.has(user.user_id);
            const isLoading = loadingExpanded.has(user.user_id);
            const weight = weightTrends?.get(user.user_id);
            const name = user.full_name ?? user.email;
            const training = rowTraining(user.user_id);
            const range = training?.range ?? null;
            // An open client starts on Log: what they typed and what the app assumed
            const viewMode = expandedRowViewMode.get(user.user_id) || 'log';
            // Training words sit on one line under the pills. A row that has any
            // keeps that line on every day, so the pills stay level across the week.
            const markers = days.map((d) => getTrainingMarker?.(user.user_id, d.key) ?? null);
            const hasMarkers = markers.some(Boolean);
            // Each day's training, for the band under the food (only worked out for an open row)
            const blocks = isExpanded
              ? days.map((d) =>
                  range
                    ? {
                        sessions: range.sessions.filter((s) => s.session_date === d.key),
                        cardioLogged: range.cardio.find((c) => c.log_date === d.key)?.minutes ?? null,
                        cardioTarget: cardioTargetOn(range.programs, d.key),
                        habits: habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], d.key),
                        inProgram: programOn(range.programs, d.key) !== null,
                      }
                    : null,
                )
              : [];

            return (
              // Every weight in this client's row reads in the unit they use
              <ClientWeights key={user.user_id} userId={user.user_id}>
                <tr className={`group tabular-nums ${rowIdx > 0 ? 'border-t border-line-divider' : ''}`}>
                  <td className="p-0 sticky left-0 bg-paper-raised z-10 scroll-edge-r">
                    <button
                      onClick={() => onToggleExpand(user.user_id)}
                      aria-expanded={isExpanded}
                      title={isExpanded ? `Close ${name}'s week` : `Open ${name}'s week`}
                      className="w-full min-h-[56px] flex items-center gap-2 pl-4 pr-3 py-2.5 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
                    >
                      <svg
                        className={`w-3 h-3 shrink-0 text-ink-muted transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                        aria-hidden
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                      </svg>
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-ink truncate max-w-[200px]">{name}</span>
                        {user.full_name && <span className="block text-xs text-ink-muted truncate max-w-[200px]">{user.email}</span>}
                      </span>
                    </button>
                  </td>
                  <td className="px-2 py-2 text-[13px] leading-[1.4] text-ink-soft whitespace-nowrap">
                    {/* Maintenance, faint, above the target it is set against */}
                    <span className={`${lead} text-ink-muted`}>maint {number(user.maintenance_calories)}</span>
                    {number(user.target_calories)}
                    <br />
                    <span className="text-ink-muted">{number(user.target_protein)}g</span>
                  </td>
                  <td className="px-2 py-2 text-[13px] leading-[1.4] text-ink-soft whitespace-nowrap">
                    {blankLead}
                    {number(user.avg_calories)}
                    <br />
                    <span className="text-ink-muted">{number(user.avg_protein)}g</span>
                  </td>
                  <td className="px-2 py-2 text-[13px] leading-[1.4] whitespace-nowrap">
                    {blankLead}
                    <span className={`font-medium ${daily.color}`} title={`${daily.label} a day`}>
                      {signed(user.daily_deficit)}
                    </span>
                    <br />
                    <span className="text-[11px] text-ink-muted">a day</span>
                  </td>
                  <td className="px-2 py-2 text-[13px] leading-[1.4] whitespace-nowrap">
                    {blankLead}
                    <span className={`font-medium ${weekly.color}`}>{signed(user.weekly_deficit)}</span>
                    <br />
                    <span className="text-[11px] text-ink-muted">
                      {user.days_logged} {user.days_logged === 1 ? 'day' : 'days'}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-xs">
                    <WeightCell trend={weight} loading={weightLoading && !weightTrends} failed={weightFailed} today={today} />
                  </td>
                  {days.map((d, idx) => {
                    const cal = Number(user[`d${idx + 1}_calories` as keyof CoachAnalyticsRow]) || 0;
                    const pro = Number(user[`d${idx + 1}_protein` as keyof CoachAnalyticsRow]) || 0;
                    const marker = markers[idx];
                    return (
                      // With training words under the pills, the space above matches the
                      // line below, so the pills stay level with the row's other columns
                      <td key={d.key} className="px-1 py-2.5" style={hasMarkers ? { paddingTop: 21, paddingBottom: 4 } : undefined}>
                        <div className="flex flex-col items-center gap-[3px] min-w-[64px]">
                          {cal === 0 ? (
                            <span className="h-[47px] flex items-center text-xs text-ink-faint" aria-label="No food logged">
                              –
                            </span>
                          ) : (
                            <>
                              <span
                                className={`w-full max-w-[72px] h-[22px] rounded-full text-xs font-medium flex items-center justify-center ${getCaloriesColor(
                                  cal,
                                  user.target_calories,
                                  user.maintenance_calories
                                )}`}
                              >
                                {cal.toLocaleString('en-US')}
                              </span>
                              <span
                                className={`w-full max-w-[72px] h-[22px] rounded-full text-xs font-medium flex items-center justify-center ${getProteinColor(
                                  pro,
                                  user.target_protein
                                )}`}
                              >
                                {pro.toFixed(0)}g
                              </span>
                            </>
                          )}
                          {/* Training words: shown even on a day with no food */}
                          {hasMarkers && (
                            <span className="h-[14px] text-[11px] leading-[14px] whitespace-nowrap">
                              {marker?.word && <span className={wordColor[marker.word]}>{marker.word}</span>}
                              {marker?.word && marker.cardio && <span className="text-ink-muted"> · </span>}
                              {marker?.cardio && <span className="text-ink">cardio</span>}
                            </span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>

                {isExpanded && (
                  <tr>
                    <td colSpan={COLUMNS} className="px-4 pt-1 pb-5 border-t border-line-divider">
                      {isLoading ? (
                        <OpenRowSkeleton />
                      ) : (
                        <div className="animate-fade-in">
                          {/* Cookbook, Training page, the weight, and Table | Log */}
                          <div className="flex items-center justify-between gap-x-4 gap-y-1 flex-wrap">
                            <div className="flex items-center gap-x-[18px] gap-y-1 flex-wrap min-w-0">
                              {onOpenCookbook && (
                                <Button variant="text" size="sm" onClick={() => onOpenCookbook(user.user_id, user.email)}>
                                  <BookIcon />
                                  Cookbook
                                </Button>
                              )}
                              {onOpenTraining && (
                                <Button variant="text" size="sm" onClick={() => onOpenTraining(user.user_id, user.email)}>
                                  <DumbbellIcon />
                                  Training
                                </Button>
                              )}
                              <WeightStrip
                                trend={weight}
                                loading={weightLoading && !weightTrends}
                                failed={weightFailed}
                                onRetry={() => onRetryWeight?.()}
                                today={today}
                              />
                              {training?.range === null && (
                                <span className="text-xs text-danger" role="alert">
                                  Training didn't load.{' '}
                                  {onRetryTraining && (
                                    <button
                                      onClick={() => onRetryTraining(user.user_id)}
                                      className="font-medium underline underline-offset-2 hover:text-ink"
                                    >
                                      Try again
                                    </button>
                                  )}
                                </span>
                              )}
                            </div>
                            <SegmentedControl
                              options={[
                                { value: 'table', label: 'Table' },
                                { value: 'log', label: 'Log' },
                              ]}
                              value={viewMode}
                              onChange={(v) => onUpdateViewMode(user.user_id, v as 'table' | 'log')}
                            />
                          </div>

                          <div className="overflow-x-auto pb-1" style={{ width: 0, minWidth: '100%' }}>
                          <div style={{ minWidth: DAYS_MIN_WIDTH }}>
                          <BandLabel>Food</BandLabel>
                          <div className="grid grid-cols-7 gap-3.5 mt-1.5">
                            {days.map((d) => {
                              const entries = expandedRowsData.get(user.user_id)?.[d.key] || [];
                              return (
                                <DayTimeline
                                  key={d.key}
                                  dayName={d.name}
                                  date={d.date}
                                  entries={entries}
                                  viewMode={viewMode === 'log' ? 'log' : 'table'}
                                  targetCalories={user.target_calories}
                                  targetProtein={user.target_protein}
                                  maintenanceCalories={user.maintenance_calories}
                                  timezone={getTimezone?.(user.user_id)}
                                  clientVisibility={getMacroVisibility?.(user.user_id)}
                                  weightKg={weight ? (weighInOn(weight.points, d.key)?.kg ?? null) : null}
                                  isToday={d.key === today}
                                  isFuture={d.key > today}
                                />
                              );
                            })}
                          </div>

                          {/* Training: its own band under the food, lined up day by day */}
                          {blocks.some((block) => block && hasTrainingDay(block)) && (
                            <>
                              <BandLabel className="mt-5">Training</BandLabel>
                              {trainingProgress?.get(user.user_id) === null && (
                                <p className="text-xs text-danger mt-1.5" role="alert">
                                  Earlier workouts didn't load.{' '}
                                  {onRetryTraining && (
                                    <button
                                      onClick={() => onRetryTraining(user.user_id)}
                                      className="font-medium underline underline-offset-2 hover:text-ink"
                                    >
                                      Try again
                                    </button>
                                  )}
                                </p>
                              )}
                              <div className="grid grid-cols-7 gap-3.5 mt-2.5">
                                {days.map((d, i) => {
                                  const block = blocks[i];
                                  return (
                                    <div key={d.key} className="min-w-0">
                                      <div className="text-[11px] text-ink-muted mb-1.5">
                                        {d.name} {d.date.getDate()}
                                      </div>
                                      {block && hasTrainingDay(block) && (
                                        <TrainingDayBlock
                                          date={d.key}
                                          today={today}
                                          {...block}
                                          progress={trainingProgress?.get(user.user_id)}
                                          clientName={firstName(user.full_name)}
                                          onOpenExercise={(exerciseId, exerciseName) =>
                                            setExercise({ userId: user.user_id, exerciseId, name: exerciseName })
                                          }
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          )}
                          </div>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </ClientWeights>
            );
          })}
        </tbody>
      </table>

      {exercise && (
        <ClientWeights userId={exercise.userId}>
          <ExerciseProgressDialog
            userId={exercise.userId}
            exerciseId={exercise.exerciseId}
            exerciseName={exercise.name}
            onClose={() => setExercise(null)}
          />
        </ClientWeights>
      )}
    </div>
  );
}
