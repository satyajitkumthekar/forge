/**
 * Cookbook PDFs, exposed as `db.cookbookPdfs` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * Each client has at most one cookbook: the PDF their coach made, stored as
 * is in the private `cookbook-pdfs` bucket at `<client id>/<random>.pdf`,
 * with one row in `cookbook_pdfs` saying which file is current. Staff upload,
 * replace and remove; the client reads, and stamps the first time they open
 * it. The server stamps who uploaded and when (see
 * supabase/migrations/20261210_weight_and_cookbook_pdfs.sql).
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 * The one exception is tidying up a file nobody points at any more: if that
 * fails, the cookbook itself is still right, so it's logged, not shown.
 */

import { supabase } from './supabase';

const BUCKET = 'cookbook-pdfs';
export const COOKBOOK_PDF_MAX_BYTES = 20 * 1024 * 1024;
export const COOKBOOK_TITLE_MAX = 80;

export interface CookbookPdf {
  userId: string;
  path: string;
  title: string;
  pageCount: number;
  sizeBytes: number;
  uploadedAt: string;
  /** When the client first opened it; null until then */
  seenAt: string | null;
}

type Row = {
  user_id: string;
  path: string;
  title: string;
  page_count: number;
  size_bytes: number;
  uploaded_at: string;
  seen_at: string | null;
};

const COLUMNS = 'user_id, path, title, page_count, size_bytes, uploaded_at, seen_at';

const fromRow = (r: Row): CookbookPdf => ({
  userId: r.user_id,
  path: r.path,
  title: r.title,
  pageCount: r.page_count,
  sizeBytes: Number(r.size_bytes),
  uploadedAt: r.uploaded_at,
  seenAt: r.seen_at,
});

async function forUser(userId: string): Promise<CookbookPdf | null> {
  const { data, error } = await supabase.from('cookbook_pdfs').select(COLUMNS).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? fromRow(data as Row) : null;
}

async function tidy(path: string): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) console.warn('[Cookbook PDF] Could not delete an old file:', path, error.message);
}

// The last few PDFs opened, kept in memory so reopening (or previewing what
// was just uploaded) is instant. Files never change at a path: a new upload
// is a new path.
const recent = new Map<string, ArrayBuffer>();
const RECENT_MAX = 3;

function remember(path: string, data: ArrayBuffer): void {
  recent.delete(path);
  recent.set(path, data);
  while (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value as string);
}

const randomId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const cookbookPdfDb = {
  /** The signed-in client's cookbook, or null */
  mine: async (): Promise<CookbookPdf | null> => {
    const { data } = await supabase.auth.getSession();
    const id = data.session?.user.id;
    if (!id) throw new Error('Not signed in');
    return forUser(id);
  },

  /** Staff: a client's cookbook, or null */
  forClient: (userId: string): Promise<CookbookPdf | null> => forUser(userId),

  /** The PDF itself */
  download: async (path: string): Promise<ArrayBuffer> => {
    const kept = recent.get(path);
    if (kept) return kept;
    const { data, error } = await supabase.storage.from(BUCKET).download(path);
    if (error) throw error;
    const bytes = await data.arrayBuffer();
    remember(path, bytes);
    return bytes;
  },

  /**
   * Staff: give a client this PDF as their cookbook, replacing any earlier one.
   * The file goes up first; only once the record points at it is the old file
   * deleted. If the record can't be saved, the new file is taken back down and
   * the client keeps what they had.
   */
  upload: async (
    userId: string,
    file: Blob,
    meta: { title: string; pageCount: number }
  ): Promise<CookbookPdf> => {
    const previous = await forUser(userId);
    const path = `${userId}/${randomId()}.pdf`;

    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(path, file, { contentType: 'application/pdf', upsert: false });
    if (uploadError) throw uploadError;

    const { data, error } = await supabase
      .from('cookbook_pdfs')
      .upsert(
        {
          user_id: userId,
          path,
          title: meta.title.trim().slice(0, COOKBOOK_TITLE_MAX),
          page_count: meta.pageCount,
          size_bytes: file.size,
        },
        { onConflict: 'user_id' }
      )
      .select(COLUMNS)
      .single();
    if (error) {
      await tidy(path);
      throw error;
    }

    if (previous && previous.path !== path) await tidy(previous.path);
    remember(path, await file.arrayBuffer());
    return fromRow(data as Row);
  },

  /** Staff: take a client's cookbook away (the record first, then the file) */
  remove: async (userId: string): Promise<void> => {
    const previous = await forUser(userId);
    if (!previous) return;
    const { error } = await supabase.from('cookbook_pdfs').delete().eq('user_id', userId);
    if (error) throw error;
    await tidy(previous.path);
  },

  /**
   * When the client's old in-app cookbook (made by AI from a PDF, no longer
   * shown in the app) was last published, or null. Admins only, by RLS;
   * anyone else gets null.
   */
  oldInAppCookbookDate: async (userId: string): Promise<string | null> => {
    const { data, error } = await supabase
      .from('anchor_cookbooks')
      .select('updated_at')
      .eq('user_id', userId)
      .eq('status', 'published')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as { updated_at: string } | null)?.updated_at ?? null;
  },

  /** The client opened it: stamped once, on their own cookbook only */
  markSeen: async (): Promise<void> => {
    const { error } = await supabase.rpc('cookbook_pdf_mark_seen');
    if (error) throw error;
  },
};
