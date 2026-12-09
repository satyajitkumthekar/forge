/**
 * CookbookPanel - one client's cookbook, for their coach: the PDF the coach
 * made, uploaded as it is (no AI, no conversion). The client sees exactly
 * this file in Meals.
 *
 *   No cookbook yet  -> Upload PDF
 *   Picked a file    -> checked here first (opens, page count, page 1), a
 *                       title from the file name, then Upload
 *   Has a cookbook   -> title, pages, size, when, whether the client has
 *                       opened it; Preview, Replace PDF, Remove
 *
 * One cookbook per client, 20 MB at most. Password-protected or damaged
 * PDFs are refused with the reason. Failures show here, nothing retries
 * on its own.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '@/lib/database';
import type { CookbookPdf } from '@/lib/db-cookbook-pdf';
import { closePdf, drawPage, openPdf, pdfProblem } from '@/lib/pdf';
import { toast } from '@/lib/toast';
import Portal from '@/components/training/Portal';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import PdfViewer from '@/components/cookbook/PdfViewer';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { dayMonth, dayShort } from '@/utils/training';
import { formatYMD } from '@/utils/date';
import {
  COOKBOOK_TITLE_MAX_CHARS,
  cookbookFileProblem,
  cookbookTitleProblem,
  firstName,
  formatFileSize,
  titleFromFileName,
} from '@/utils/cookbook-pdf';

interface CookbookPanelProps {
  userId: string;
  email: string;
  fullName?: string | null;
  onClose: () => void;
}

/** A file picked and checked, waiting for Upload */
interface Staged {
  file: File;
  pageCount: number;
  thumb: string | null;
  title: string;
}

const dayOf = (iso: string) => dayShort(formatYMD(new Date(iso)));

/** Page 1 of a PDF as a small picture, and its page count */
async function inspect(bytes: ArrayBuffer): Promise<{ pageCount: number; thumb: string | null }> {
  const doc = await openPdf(bytes);
  try {
    let thumb: string | null = null;
    try {
      thumb = (await drawPage(await doc.getPage(1), 120, 1)).url;
    } catch (err) {
      // A page that won't draw still leaves a usable PDF; the tile shows an icon
      console.error('[Cookbook] Could not draw page 1:', err);
    }
    return { pageCount: doc.numPages, thumb };
  } finally {
    closePdf(doc);
  }
}

function PdfTile({ thumb, loading }: { thumb: string | null; loading?: boolean }) {
  return (
    <div className="relative w-[84px] shrink-0 rounded-[3px] overflow-hidden bg-white border border-line shadow-card" style={{ paddingTop: '141.4%' }}>
      {thumb ? (
        <img src={thumb} alt="Page 1" className="absolute inset-0 w-full h-full object-cover animate-fade-in" draggable={false} />
      ) : loading ? (
        <div className="absolute inset-0 skeleton-shimmer" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] font-semibold tracking-wider text-ink-faint">PDF</div>
      )}
    </div>
  );
}

export default function CookbookPanel({ userId, email, fullName, onClose }: CookbookPanelProps) {
  const name = firstName(fullName, email);
  const displayName = fullName?.trim() || email;

  const [current, setCurrent] = useState<CookbookPdf | null | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [currentThumb, setCurrentThumb] = useState<string | null>(null);
  const [thumbLoading, setThumbLoading] = useState(false);
  // The old AI-made in-app cookbook (hidden once this ships): its date, if published
  const [oldCookbookDate, setOldCookbookDate] = useState<string | null>(null);

  const [checking, setChecking] = useState(false);
  const [staged, setStaged] = useState<Staged | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [titleProblem, setTitleProblem] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const thumbs = useRef<Set<string>>(new Set());

  const keepThumb = (url: string | null) => {
    if (url) thumbs.current.add(url);
    return url;
  };

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      thumbs.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  const busy = uploading || removing || checking;

  // Escape closes, unless something is being saved
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy && !previewing && !confirmRemove) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, previewing, confirmRemove, onClose]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    setCurrent(undefined);
    try {
      const [pdf, oldDate] = await Promise.all([
        db.cookbookPdfs.forClient(userId),
        db.cookbookPdfs.oldInAppCookbookDate(userId).catch(() => null),
      ]);
      if (!live.current) return;
      setOldCookbookDate(oldDate);
      setCurrent(pdf);
    } catch (err) {
      console.error('[Cookbook] Load failed:', err);
      if (live.current) setLoadFailed(true);
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  // Page 1 of the current cookbook, for the tile
  useEffect(() => {
    if (!current) {
      setCurrentThumb(null);
      return;
    }
    let cancelled = false;
    setThumbLoading(true);
    (async () => {
      try {
        const { thumb } = await inspect(await db.cookbookPdfs.download(current.path));
        if (cancelled || !live.current) return;
        setCurrentThumb(keepThumb(thumb));
      } catch (err) {
        console.error('[Cookbook] Thumbnail failed:', err);
        if (!cancelled && live.current) setCurrentThumb(null);
      } finally {
        if (!cancelled && live.current) setThumbLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [current]);

  const pick = () => {
    if (busy) return;
    fileInput.current?.click();
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInput.current) fileInput.current.value = '';
    if (!file) return;

    setFileProblem(null);
    setUploadError(null);
    setTitleProblem(null);
    const problem = cookbookFileProblem(file);
    if (problem) {
      setStaged(null);
      setFileProblem(problem);
      return;
    }

    setChecking(true);
    setStaged(null);
    try {
      const { pageCount, thumb } = await inspect(await file.arrayBuffer());
      if (!live.current) return;
      setStaged({ file, pageCount, thumb: keepThumb(thumb), title: titleFromFileName(file.name) });
    } catch (err) {
      console.error('[Cookbook] Check failed:', err);
      if (!live.current) return;
      const kind = pdfProblem(err);
      setFileProblem(
        kind === 'password'
          ? 'This PDF is locked with a password, so clients could not open it. Save a copy without a password and try again.'
          : kind === 'invalid'
            ? "This PDF is damaged or isn't really a PDF. Export it again and try again."
            : "Couldn't check this PDF. Check your connection and try again."
      );
    } finally {
      if (live.current) setChecking(false);
    }
  };

  const upload = async () => {
    if (!staged || uploading) return;
    const issue = cookbookTitleProblem(staged.title);
    if (issue) {
      setTitleProblem(issue);
      return;
    }
    const replacing = !!current;
    setUploading(true);
    setUploadError(null);
    try {
      const saved = await db.cookbookPdfs.upload(userId, staged.file, {
        title: staged.title.trim(),
        pageCount: staged.pageCount,
      });
      if (!live.current) return;
      setCurrentThumb(staged.thumb);
      setStaged(null);
      setCurrent(saved);
      toast.success(replacing ? `Replaced. ${name} will see the new one in Meals.` : `Uploaded. ${name} will see it in Meals.`);
    } catch (err) {
      console.error('[Cookbook] Upload failed:', err);
      if (live.current) setUploadError("Couldn't upload. Check your connection and try again.");
    } finally {
      if (live.current) setUploading(false);
    }
  };

  const remove = async () => {
    setConfirmRemove(false);
    setRemoving(true);
    try {
      await db.cookbookPdfs.remove(userId);
      if (!live.current) return;
      setCurrent(null);
      toast.success(`Removed from ${name}'s Meals`);
    } catch (err) {
      console.error('[Cookbook] Remove failed:', err);
      toast.error("Couldn't remove it. Check your connection and try again.");
    } finally {
      if (live.current) setRemoving(false);
    }
  };

  const loadPreview = useCallback(() => {
    if (!current) return Promise.reject(new Error('No cookbook'));
    return db.cookbookPdfs.download(current.path);
  }, [current]);

  const oldNote =
    oldCookbookDate && !current ? (
      <div className="flex items-start gap-2.5 rounded-card border border-warn/40 bg-warn-soft/40 px-4 py-3 text-sm text-ink animate-fade-in">
        <span className="mt-1.5 w-2 h-2 rounded-full bg-warn shrink-0" aria-hidden="true" />
        <p>
          {name}'s old in-app cookbook from {dayMonth(formatYMD(new Date(oldCookbookDate)))} disappears when this ships. Upload their PDF to replace it.
        </p>
      </div>
    ) : null;

  return (
    <Portal>
      <div className="fixed inset-x-0 bottom-0 z-[60] bg-paper overflow-y-auto" style={{ top: 'var(--safe-top, 0px)' }} role="dialog" aria-modal="true" aria-label={`Cookbook for ${displayName}`}>
        <input ref={fileInput} type="file" accept="application/pdf,.pdf" onChange={onFile} className="hidden" />

        {/* Sticky frosted header */}
        <div className="sticky top-0 z-10 px-4 py-3 bg-paper/85 backdrop-blur-md border-b border-line/70">
          <div className="max-w-2xl mx-auto flex items-center gap-2">
            <button
              onClick={onClose}
              disabled={uploading || removing}
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150 disabled:opacity-40"
              aria-label="Close"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold tracking-tight text-ink">Cookbook</h1>
              <p className="text-[11px] text-ink-muted truncate">{fullName ? `${fullName} · ${email}` : email}</p>
            </div>
          </div>
        </div>

        <div className="max-w-2xl mx-auto px-4 py-6 space-y-4 pb-16">
          {loadFailed ? (
            <div className="text-center py-16" role="alert">
              <p className="text-sm font-medium text-ink">Couldn't load the cookbook</p>
              <p className="text-xs text-ink-muted mt-1">Check your connection and try again.</p>
              <Button variant="secondary" size="sm" className="mt-4" onClick={load}>
                Try again
              </Button>
            </div>
          ) : current === undefined ? (
            <div className="flex gap-4 bg-paper-raised rounded-card border border-line p-4 shadow-card">
              <Skeleton className="w-[84px] h-[119px] rounded-[3px]" />
              <div className="flex-1 pt-1">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/2 mt-2" />
                <Skeleton className="h-3 w-1/3 mt-2" />
              </div>
            </div>
          ) : (
            <>
              {/* The cookbook the client has now */}
              {current && !staged && (
                <div className="flex gap-4 bg-paper-raised rounded-card border border-line p-4 shadow-card animate-fade-in">
                  <PdfTile thumb={currentThumb} loading={thumbLoading} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold tracking-tight text-ink break-words">{current.title}</div>
                    <div className="text-xs text-ink-muted mt-1 tabular-nums">
                      {current.pageCount} page{current.pageCount === 1 ? '' : 's'} · {formatFileSize(current.sizeBytes)} · uploaded {dayOf(current.uploadedAt)}
                    </div>
                    <div className={`text-xs mt-1 ${current.seenAt ? 'text-accent-700 font-medium' : 'text-ink-faint'}`}>
                      {current.seenAt ? `Opened ${dayOf(current.seenAt)}` : 'Not opened yet'}
                    </div>
                    <div className="flex flex-wrap gap-2 mt-3">
                      <Button size="sm" variant="secondary" onClick={() => setPreviewing(true)} disabled={busy}>
                        Preview
                      </Button>
                      <Button size="sm" variant="secondary" onClick={pick} disabled={busy}>
                        Replace PDF
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(true)} disabled={busy}>
                        {removing ? 'Removing…' : 'Remove'}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Nothing yet */}
              {!current && !staged && !checking && (
                <div className="text-center py-12 bg-paper-raised rounded-card border border-line shadow-card animate-fade-in">
                  <div className="w-12 h-12 mx-auto mb-3 bg-paper-inset rounded-full flex items-center justify-center">
                    <svg className="w-6 h-6 text-ink-soft" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                    </svg>
                  </div>
                  <p className="text-sm font-medium text-ink">No cookbook yet</p>
                  <p className="text-xs text-ink-muted mt-1 max-w-xs mx-auto">
                    Upload the PDF you made for {name}. They'll see it in Meals.
                  </p>
                  <Button size="sm" className="mt-5" onClick={pick} disabled={busy}>
                    Upload PDF
                  </Button>
                  <p className="text-[11px] text-ink-faint mt-3">PDF only, up to 20 MB</p>
                </div>
              )}

              {/* Checking a picked file */}
              {checking && (
                <div className="flex gap-4 bg-paper-raised rounded-card border border-line p-4 shadow-card" aria-live="polite">
                  <PdfTile thumb={null} loading />
                  <div className="flex-1 pt-1">
                    <p className="text-sm text-ink">Checking the PDF…</p>
                    <Skeleton className="h-3 w-1/2 mt-3" />
                  </div>
                </div>
              )}

              {/* Picked and checked: name it, then upload */}
              {staged && (
                <div className="bg-paper-raised rounded-card border border-line p-4 shadow-card animate-fade-in">
                  <div className="flex gap-4">
                    <PdfTile thumb={staged.thumb} />
                    <div className="min-w-0 flex-1">
                      <label htmlFor="cookbook-title" className="block text-xs font-medium text-ink-soft mb-1.5">
                        Title {name} sees
                      </label>
                      <input
                        id="cookbook-title"
                        value={staged.title}
                        onChange={(e) => {
                          setStaged({ ...staged, title: e.target.value });
                          if (titleProblem) setTitleProblem(null);
                        }}
                        maxLength={COOKBOOK_TITLE_MAX_CHARS}
                        disabled={uploading}
                        className={`w-full px-3 py-2 text-base md:text-sm text-ink bg-paper-raised border rounded-ctrl focus:outline-none focus:ring-1 focus:ring-ink-muted ${
                          titleProblem ? 'border-danger' : 'border-line-strong'
                        }`}
                      />
                      {titleProblem && <p className="text-xs text-danger mt-1">{titleProblem}</p>}
                      <div className="text-xs text-ink-muted mt-2 tabular-nums">
                        {staged.pageCount} page{staged.pageCount === 1 ? '' : 's'} · {formatFileSize(staged.file.size)}
                      </div>
                      {current && <div className="text-xs text-ink-soft mt-1">Replaces {current.title}</div>}
                    </div>
                  </div>
                  {uploadError && (
                    <p className="text-sm text-danger mt-3" role="alert">
                      {uploadError}
                    </p>
                  )}
                  <div className="flex justify-end gap-2 mt-4 pt-3 border-t border-line">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setStaged(null);
                        setUploadError(null);
                      }}
                      disabled={uploading}
                    >
                      Cancel
                    </Button>
                    <Button size="sm" onClick={upload} disabled={uploading}>
                      {uploading ? `Uploading ${formatFileSize(staged.file.size)}…` : current ? 'Replace' : 'Upload'}
                    </Button>
                  </div>
                </div>
              )}

              {fileProblem && (
                <div className="rounded-card border border-danger/30 bg-paper-raised px-4 py-3 shadow-card animate-fade-in" role="alert">
                  <p className="text-sm text-ink">{fileProblem}</p>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={pick}>
                    Choose another PDF
                  </Button>
                </div>
              )}

              {oldNote}
            </>
          )}
        </div>

        <ConfirmDialog
          open={confirmRemove}
          title={`Remove ${name}'s cookbook?`}
          message="It disappears from their Meals. You can upload it again any time."
          confirmLabel="Remove"
          destructive
          onConfirm={remove}
          onCancel={() => setConfirmRemove(false)}
        />
      </div>

      {previewing && current && (
        <PdfViewer title={current.title} load={loadPreview} whose="this" backLabel="Close preview" onClose={() => setPreviewing(false)} />
      )}
    </Portal>
  );
}
