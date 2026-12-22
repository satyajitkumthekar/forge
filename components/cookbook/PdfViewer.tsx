/**
 * PdfViewer - a cookbook PDF, full screen, exactly as the coach made it:
 * its pages one under another, fitted to the screen's width on the app's
 * paper background, a back arrow with the title, and a small "3 / 12"
 * while scrolling. Pinch to zoom (the app otherwise blocks zoom on Android,
 * so the viewport rule is relaxed while this is open).
 *
 * Pages are drawn as they come near the screen and let go once far away,
 * so a 50-page PDF stays light on a phone. Mount it only while open.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Portal from '@/components/training/Portal';
import Button from '@/components/ui/Button';
import { closePdf, drawPage, openPdf, pageRatio, pdfProblem, type PageImage, type PDFDocumentProxy } from '@/lib/pdf';

interface PdfViewerProps {
  title: string;
  /** The PDF's bytes (the caller caches them) */
  load: () => Promise<ArrayBuffer>;
  onClose: () => void;
  /** It opened: the caller stamps the client's first look */
  onOpened?: (pageCount: number) => void;
  /** Words for the failure message: "your cookbook" for clients */
  whose?: 'your' | 'this';
  backLabel?: string;
}

/** Pages drawn ahead of and behind the one on screen */
const AHEAD = 3;
const BEHIND = 2;
/** Pages further than this from the one on screen are let go */
const KEEP = 6;
/** A4 until the first page says otherwise */
const DEFAULT_RATIO = 1.414;

const ZOOMABLE = 'width=device-width, initial-scale=1, viewport-fit=cover';

export default function PdfViewer({ title, load, onClose, onOpened, whose = 'your', backLabel = 'Back' }: PdfViewerProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [ratios, setRatios] = useState<number[]>([]);
  const [images, setImages] = useState<Record<number, PageImage>>({});
  const [current, setCurrent] = useState(0);
  const [counterVisible, setCounterVisible] = useState(false);
  const [width, setWidth] = useState(0);

  const docRef = useRef<PDFDocumentProxy | null>(null);
  const imagesRef = useRef<Record<number, PageImage>>({});
  const inFlight = useRef<Set<number>>(new Set());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const live = useRef(true);
  const counterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onOpenedRef = useRef(onOpened);
  onOpenedRef.current = onOpened;
  const loadRef = useRef(load);
  loadRef.current = load;
  // The drawing loop reads these, so it always works from where the reader is now
  const currentRef = useRef(0);
  currentRef.current = current;
  const widthRef = useRef(0);
  widthRef.current = width;

  // Pinch zoom while open, the app's rule back on close
  useEffect(() => {
    const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="viewport"]'));
    const before = metas.map((m) => m.content);
    metas.forEach((m) => (m.content = ZOOMABLE));
    return () => metas.forEach((m, i) => (m.content = before[i]));
  }, []);

  // Escape closes (desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Everything drawn is let go on close
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      Object.values(imagesRef.current).forEach((img) => URL.revokeObjectURL(img.url));
      imagesRef.current = {};
      closePdf(docRef.current);
      docRef.current = null;
      if (counterTimer.current) clearTimeout(counterTimer.current);
    };
  }, []);

  // Open the PDF (again on Try again)
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setProblem(null);
    (async () => {
      try {
        const data = await loadRef.current();
        const doc = await openPdf(data);
        if (cancelled || !live.current) {
          closePdf(doc);
          return;
        }
        closePdf(docRef.current);
        docRef.current = doc;
        const first = await doc.getPage(1);
        const ratio = pageRatio(first);
        if (cancelled || !live.current) return;
        setPageCount(doc.numPages);
        setRatios(Array.from({ length: doc.numPages }, () => ratio));
        setStatus('ready');
        onOpenedRef.current?.(doc.numPages);
      } catch (err) {
        if (cancelled || !live.current) return;
        console.error('[PdfViewer] Could not open:', err);
        const kind = pdfProblem(err);
        setProblem(
          kind === 'password'
            ? `${whose === 'your' ? 'Your' : 'This'} cookbook is locked with a password, so it can't be shown. ${whose === 'your' ? 'Ask your coach for a new copy.' : 'Upload a copy without a password.'}`
            : kind === 'invalid'
              ? `${whose === 'your' ? 'Your' : 'This'} cookbook file is damaged. ${whose === 'your' ? 'Ask your coach to upload it again.' : 'Upload it again.'}`
              : `Couldn't open ${whose} cookbook. Check your connection and try again.`
        );
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, whose]);

  // The column's width, for drawing pages at the right sharpness
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.min(el.clientWidth - 24, 860));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Draw the pages near the one on screen, closest first, one at a time
  const pump = useCallback(async () => {
    const doc = docRef.current;
    const width = widthRef.current;
    const current = currentRef.current;
    if (!doc || width <= 0 || inFlight.current.size > 0) return;
    const wanted: number[] = [];
    for (let i = Math.max(0, current - BEHIND); i <= Math.min(doc.numPages - 1, current + AHEAD); i++) {
      if (!imagesRef.current[i]) wanted.push(i);
    }
    if (wanted.length === 0) return;
    wanted.sort((a, b) => Math.abs(a - current) - Math.abs(b - current));
    const index = wanted[0];
    inFlight.current.add(index);
    try {
      const page = await doc.getPage(index + 1);
      const ratio = pageRatio(page);
      const image = await drawPage(page, width);
      if (!live.current || docRef.current !== doc) {
        URL.revokeObjectURL(image.url);
        return;
      }
      imagesRef.current = { ...imagesRef.current, [index]: image };
      setImages(imagesRef.current);
      setRatios((prev) => (prev[index] === ratio ? prev : prev.map((r, i) => (i === index ? ratio : r))));
    } catch (err) {
      // One page failing to draw leaves its placeholder; the rest carry on
      console.error('[PdfViewer] Could not draw page', index + 1, err);
    } finally {
      inFlight.current.delete(index);
    }
    if (live.current) pump();
  }, []);

  useEffect(() => {
    if (status === 'ready') pump();
  }, [status, current, width, pump]);

  // Let go of pages far from the one on screen
  useEffect(() => {
    const keep: Record<number, PageImage> = {};
    let dropped = false;
    for (const [key, img] of Object.entries(imagesRef.current)) {
      const i = Number(key);
      if (Math.abs(i - current) > KEEP) {
        URL.revokeObjectURL(img.url);
        dropped = true;
      } else {
        keep[i] = img;
      }
    }
    if (dropped) {
      imagesRef.current = keep;
      setImages(keep);
    }
  }, [current]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const middle = el.scrollTop + el.clientHeight / 2;
    let index = 0;
    for (let i = 0; i < pageRefs.current.length; i++) {
      const page = pageRefs.current[i];
      if (page && page.offsetTop <= middle) index = i;
      else if (page) break;
    }
    if (index !== current) setCurrent(index);
    setCounterVisible(true);
    if (counterTimer.current) clearTimeout(counterTimer.current);
    counterTimer.current = setTimeout(() => setCounterVisible(false), 1200);
  };

  return (
    <Portal>
      <div
        className="fixed inset-x-0 bottom-0 z-[60] bg-paper flex flex-col animate-fade-in"
        style={{ top: 'var(--safe-top, 0px)' }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="shrink-0 bg-paper-raised/80 backdrop-blur-md border-b border-line/70 px-4 md:px-6 py-3">
          <div className="max-w-3xl mx-auto flex items-center gap-2">
            <button
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              aria-label={backLabel}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 className="min-w-0 text-sm font-semibold tracking-tight text-ink truncate">{title}</h1>
          </div>
        </div>

        <div ref={scrollRef} onScroll={onScroll} className="relative flex-1 overflow-y-auto overscroll-contain">
          <div
            className="max-w-3xl mx-auto px-3 md:px-6 pt-4 space-y-3"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 56px)' }}
          >
            {status === 'loading' &&
              [0, 1].map((i) => (
                <div key={i} className="relative w-full rounded-[3px] overflow-hidden bg-paper-raised shadow-card" style={{ paddingTop: `${DEFAULT_RATIO * 100}%` }}>
                  <div className="absolute inset-0 skeleton-shimmer" />
                </div>
              ))}

            {status === 'error' && (
              <div className="py-24 text-center animate-fade-in" role="alert">
                <p className="text-sm font-medium text-ink max-w-xs mx-auto">{problem}</p>
                <Button variant="secondary" size="sm" className="mt-4" onClick={() => setAttempt((a) => a + 1)}>
                  Try again
                </Button>
              </div>
            )}

            {status === 'ready' &&
              ratios.map((ratio, i) => {
                const img = images[i];
                return (
                  <div
                    key={i}
                    ref={(el) => {
                      pageRefs.current[i] = el;
                    }}
                    className="relative w-full rounded-[3px] overflow-hidden bg-white shadow-card"
                    style={{ paddingTop: `${ratio * 100}%` }}
                  >
                    {img ? (
                      <img
                        src={img.url}
                        alt={`Page ${i + 1} of ${pageCount}`}
                        className="absolute inset-0 w-full h-full select-none animate-fade-in"
                        draggable={false}
                      />
                    ) : (
                      <div className="absolute inset-0 skeleton-shimmer opacity-60" aria-label={`Page ${i + 1} of ${pageCount}, loading`} />
                    )}
                  </div>
                );
              })}
          </div>
        </div>

        {status === 'ready' && pageCount > 1 && (
          <div
            className={`pointer-events-none fixed left-1/2 -translate-x-1/2 z-[61] rounded-full bg-scrim/80 px-3 py-1 text-xs font-medium text-white tabular-nums shadow-overlay transition-opacity duration-300 ${
              counterVisible ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
            aria-hidden
          >
            {current + 1} / {pageCount}
          </div>
        )}
      </div>
    </Portal>
  );
}
