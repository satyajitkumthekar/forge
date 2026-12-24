/**
 * ProgressPhotos - a client's front, side and back pictures by day.
 *
 * On Progress it is one quiet row ("Progress pictures"). The row opens a
 * window of its own: a full screen for the client, who adds today's three
 * pictures and can replace or remove any of theirs; a pop-up for the coach,
 * who only looks. A picture opens large when tapped.
 *
 * Pictures are shrunk on the device before they are sent. A failed upload
 * says so and leaves the slot as it was (no hidden retries).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import Portal from '@/components/training/Portal';
import { CloseButton, ExerciseDialogFrame } from '@/components/training/admin/ExerciseProgressDialog';
import { db } from '@/lib/database';
import { PHOTO_VIEWS, PHOTO_VIEW_LABELS, photoDays, type PhotoView, type ProgressPhoto } from '@/lib/db-progress-photos';
import { toast } from '@/lib/toast';
import { compressImage } from '@/utils/image';
import { dayShort, plural, relativeDay, trainingErrorMessage } from '@/utils/training';

interface ProgressPhotosProps {
  userId: string;
  today: string;
  who: 'client' | 'coach';
}

/** The longest side a picture is shrunk to before upload */
const PHOTO_MAX_SIDE = 1600;

const dayTitle = (date: string, today: string): string => {
  const when = relativeDay(date, today);
  return when === 'Today' || when === 'Yesterday' ? `${when} · ${dayShort(date)}` : dayShort(date);
};

/** Front, side and back next to each other (set here: the three-column class is not in the built styles) */
const THREE_ACROSS = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 } as const;

/** The row on Progress, and the window it opens */
export default function ProgressPhotosRow({ userId, today, who }: ProgressPhotosProps) {
  const [open, setOpen] = useState(false);
  const [summary, setSummary] = useState<{ days: number; latest: string | null } | null>(() => getCached(CACHE_KEYS.progressPhotos(userId)));
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const fresh = await db.progressPhotos.summary(userId);
      setSummary(fresh);
      setCached(CACHE_KEYS.progressPhotos(userId), fresh);
    } catch (err) {
      console.error('[ProgressPhotos] Summary failed:', err);
      setFailed(true);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  const line = failed
    ? "Couldn't load"
    : !summary
      ? ''
      : summary.latest
        ? `${plural(summary.days, 'day')} · last on ${dayShort(summary.latest)}`
        : who === 'client'
          ? 'Front, side and back'
          : 'None yet';

  return (
    <>
      <Card className="overflow-hidden">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full flex items-center gap-2.5 min-h-[56px] pl-4 pr-2.5 py-2 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
        >
          <span className="flex-1 min-w-0">
            <span className="block text-sm font-medium text-ink">Progress pictures</span>
            <span className={`block text-xs mt-px ${failed ? 'text-danger' : 'text-ink-muted'}`}>{line || ' '}</span>
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="text-ink-faint shrink-0" aria-hidden>
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
      </Card>

      {open && (
        <PhotosWindow
          userId={userId}
          today={today}
          who={who}
          onClose={() => {
            setOpen(false);
            load();
          }}
        />
      )}
    </>
  );
}

function PhotosWindow({ userId, today, who, onClose }: ProgressPhotosProps & { onClose: () => void }) {
  const [photos, setPhotos] = useState<ProgressPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<PhotoView | null>(null);
  const [viewing, setViewing] = useState<ProgressPhoto | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<PhotoView>('front');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const viewingRef = useRef(viewing);
  viewingRef.current = viewing;

  const load = useCallback(async () => {
    setError(null);
    try {
      setPhotos(await db.progressPhotos.list(userId));
    } catch (err) {
      console.error('[ProgressPhotos] Load failed:', err);
      setError(trainingErrorMessage(err, "Couldn't load the pictures."));
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  // The client's full screen closes on Escape (the coach's pop-up handles its own)
  useEffect(() => {
    if (who !== 'client') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || viewingRef.current) return;
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [who]);

  const pick = (view: PhotoView) => {
    target.current = view;
    fileRef.current?.click();
  };

  // Today's picture for a view: shrunk, sent, then shown. Adding again replaces it.
  const add = async (view: PhotoView, file: File) => {
    if (busy) return;
    setBusy(view);
    try {
      const small = await compressImage(file, PHOTO_MAX_SIDE, 0.8);
      const saved = await db.progressPhotos.upload(today, view, small);
      setPhotos((prev) => [saved, ...(prev ?? []).filter((p) => !(p.taken_on === today && p.view === view))]);
      setViewing((current) => (current && current.taken_on === today && current.view === view ? saved : current));
    } catch (err) {
      console.error('[ProgressPhotos] Upload failed:', err);
      toast.error(trainingErrorMessage(err, "Couldn't add that picture. Try again."));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (photo: ProgressPhoto) => {
    try {
      await db.progressPhotos.remove(photo);
      setPhotos((prev) => (prev ?? []).filter((p) => p.id !== photo.id));
      setViewing(null);
    } catch (err) {
      console.error('[ProgressPhotos] Remove failed:', err);
      toast.error(trainingErrorMessage(err, "Couldn't remove that picture. Try again."));
    }
  };

  const days = photoDays(photos ?? []);
  const todays = days.find((d) => d.date === today);
  const earlier = days.filter((d) => d.date !== today);

  const body = (
    <div className="px-4 pb-8">
      {error ? (
        <div className="py-10 text-center">
          <p className="text-sm text-ink" role="alert">
            {error}
          </p>
          <Button variant="secondary" size="sm" className="mt-4" onClick={load}>
            Try again
          </Button>
        </div>
      ) : !photos ? (
        <div className="mt-3" style={THREE_ACROSS} aria-busy="true" aria-label="Loading pictures">
          {PHOTO_VIEWS.map((view) => (
            <div key={view} style={{ aspectRatio: '3 / 4' }}>
              <Skeleton className="w-full h-full rounded-[12px]" />
            </div>
          ))}
        </div>
      ) : (
        <>
          {who === 'client' && (
            <section>
              <h3 className="text-[13px] font-semibold text-ink mt-3 mb-2">{dayTitle(today, today)}</h3>
              <div style={THREE_ACROSS}>
                {PHOTO_VIEWS.map((view) => (
                  <Slot
                    key={view}
                    view={view}
                    photo={todays?.photos[view]}
                    busy={busy === view}
                    onAdd={() => pick(view)}
                    onOpen={setViewing}
                  />
                ))}
              </div>
            </section>
          )}

          {(who === 'coach' ? days : earlier).map((day) => (
            <section key={day.date}>
              <h3 className="text-[13px] font-semibold text-ink mt-6 mb-2">{dayTitle(day.date, today)}</h3>
              <div style={THREE_ACROSS}>
                {PHOTO_VIEWS.map((view) => (
                  <Slot key={view} view={view} photo={day.photos[view]} onOpen={setViewing} />
                ))}
              </div>
            </section>
          ))}

          {who === 'coach' && days.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No pictures yet</p>}
        </>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) add(target.current, file);
        }}
      />

      {viewing && (
        <PhotoViewer
          photo={viewing}
          title={`${PHOTO_VIEW_LABELS[viewing.view]} · ${dayShort(viewing.taken_on)}`}
          busy={busy !== null}
          onClose={() => setViewing(null)}
          // Only today's picture can be swapped: a new one is always today's
          onReplace={who === 'client' && viewing.taken_on === today ? () => pick(viewing.view) : undefined}
          onRemove={who === 'client' ? () => remove(viewing) : undefined}
        />
      )}
    </div>
  );

  if (who === 'coach') {
    return (
      <ExerciseDialogFrame label="Progress pictures" onClose={onClose}>
        <div className="flex items-center justify-between gap-3 pl-4 pr-2 pt-3">
          <h2 className="text-[17px] font-semibold text-ink">Progress pictures</h2>
          <CloseButton onClose={onClose} />
        </div>
        {body}
      </ExerciseDialogFrame>
    );
  }

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[65] bg-paper overflow-y-auto overscroll-contain animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-label="Progress pictures"
      >
        <div className="max-w-lg mx-auto">
          <div className="flex items-center gap-1 px-1.5 pt-2" style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 8px)' }}>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep outline-none focus-visible:ring-1 focus-visible:ring-ink-muted transition-colors duration-150"
              aria-label="Back to Progress"
              autoFocus
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <h2 className="text-[17px] font-semibold text-ink">Progress pictures</h2>
          </div>
          {body}
        </div>
      </div>
    </Portal>
  );
}

interface SlotProps {
  view: PhotoView;
  photo: ProgressPhoto | undefined;
  busy?: boolean;
  /** Given for today's slots on the client's screen: an empty one adds a picture */
  onAdd?: () => void;
  onOpen: (photo: ProgressPhoto) => void;
}

/** One view of one day: the picture, an empty slot to add one, or a blank */
function Slot({ view, photo, busy = false, onAdd, onOpen }: SlotProps) {
  const label = PHOTO_VIEW_LABELS[view];
  const frame = 'relative w-full overflow-hidden rounded-[12px]';
  return (
    <div>
      {photo ? (
        <button
          type="button"
          onClick={() => onOpen(photo)}
          aria-label={`${label}: open the picture`}
          className={`${frame} block border border-line bg-paper-inset outline-none focus-visible:ring-1 focus-visible:ring-ink-muted`}
          style={{ aspectRatio: '3 / 4' }}
        >
          <img src={photo.url} alt="" className="absolute inset-0 w-full h-full object-cover animate-fade-in" />
          {busy && <Spinner over />}
        </button>
      ) : onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          disabled={busy}
          aria-label={`Add the ${label.toLowerCase()} picture`}
          className={`${frame} flex items-center justify-center border border-dashed border-line-strong text-ink-muted hover:border-ink-muted hover:text-ink active:bg-paper-inset transition-colors duration-150`}
          style={{ aspectRatio: '3 / 4' }}
        >
          {busy ? (
            <Spinner />
          ) : (
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
          )}
        </button>
      ) : (
        <div className={`${frame} bg-paper-inset`} style={{ aspectRatio: '3 / 4' }} aria-label={`No ${label.toLowerCase()} picture`} />
      )}
      <div className="mt-1 text-center text-xs text-ink-muted">{label}</div>
    </div>
  );
}

function Spinner({ over = false }: { over?: boolean }) {
  const icon = (
    <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  );
  if (!over) return <span className="text-ink-muted">{icon}</span>;
  return <span className="absolute inset-0 flex items-center justify-center bg-scrim/40 text-white">{icon}</span>;
}

interface PhotoViewerProps {
  photo: ProgressPhoto;
  title: string;
  busy: boolean;
  onClose: () => void;
  onReplace?: () => void;
  onRemove?: () => void;
}

/** One picture, large. The client gets Replace (today's) and Remove; the coach only looks. */
function PhotoViewer({ photo, title, busy, onClose, onReplace, onRemove }: PhotoViewerProps) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <Portal>
      <div className="fixed inset-0 z-[90] flex flex-col" role="dialog" aria-modal="true" aria-label={title}>
        <div className="absolute inset-0 bg-scrim/95 animate-fade-in" onClick={onClose} />

        <div className="relative flex items-center justify-between px-3 text-white" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
          <div className="px-1 py-3 text-sm font-semibold">{title}</div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the picture"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-ctrl hover:bg-white/10 active:bg-white/20 transition duration-150"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="relative flex-1 min-h-0 flex items-center justify-center px-4 pb-4 pointer-events-none">
          <img src={photo.url} alt={title} className="max-w-full max-h-full object-contain rounded-card animate-fade-in pointer-events-auto" />
        </div>

        {(onReplace || onRemove) && (
          <div
            className="relative flex gap-2 px-4 max-w-md w-full mx-auto"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
          >
            {onReplace && (
              <Button variant="secondary" className="flex-1" onClick={onReplace} disabled={busy}>
                {busy ? 'Adding…' : 'Replace'}
              </Button>
            )}
            {onRemove && (
              <Button variant="destructive" className="flex-1" onClick={() => setConfirmRemove(true)} disabled={busy}>
                Remove
              </Button>
            )}
          </div>
        )}

        <ConfirmDialog
          open={confirmRemove}
          title="Remove this picture?"
          message="It is deleted for you and your coach. This can't be undone."
          confirmLabel="Remove"
          destructive
          onConfirm={() => {
            setConfirmRemove(false);
            onRemove?.();
          }}
          onCancel={() => setConfirmRemove(false)}
        />
      </div>
    </Portal>
  );
}
