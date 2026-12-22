/**
 * FoodPhotoViewer - a full-screen look at the photo a food log was sent
 * with. The client can remove it; staff pass no handler and only look.
 */

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { deletedInLine } from '@/utils/food-photos';

interface FoodPhotoViewerProps {
  /** The signed link and when the food was logged; null closes the viewer */
  photo: { url: string; created_at: string } | null;
  /** "Meal 2" */
  title: string;
  onClose: () => void;
  onRemove?: () => void;
}

export default function FoodPhotoViewer({ photo, title, onClose, onRemove }: FoodPhotoViewerProps) {
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!photo || typeof document === 'undefined') return null;

  // Portaled to <body>: inside a screen it sits under the tab bar, which
  // would cover the Remove button
  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col" role="dialog" aria-modal="true" aria-label={`${title} photo`}>
      <div className="absolute inset-0 bg-scrim/95 animate-fade-in" onClick={onClose} />

      {/* Top bar */}
      <div
        className="relative flex items-center justify-between px-3 text-white"
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}
      >
        <div className="px-1 py-3">
          <div className="text-sm font-semibold tracking-tight">{title}</div>
          <div className="text-xs text-white/60">{deletedInLine(photo.created_at)}</div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close photo"
          className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-ctrl hover:bg-white/10 active:bg-white/20 transition duration-150"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Photo */}
      <div
        className="relative flex-1 min-h-0 flex items-center justify-center px-4 pointer-events-none"
        style={onRemove ? undefined : { paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 16px)' }}
      >
        <img
          src={photo.url}
          alt={`${title} photo`}
          className="max-w-full max-h-full object-contain rounded-card animate-fade-in pointer-events-auto"
        />
      </div>

      {/* Owner action */}
      {onRemove && (
        <div
          className="relative flex justify-center px-4 pt-1"
          style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 8px)' }}
        >
          {/* Quiet words, not a filled button: the dialog that follows asks first */}
          <button
            type="button"
            onClick={() => setConfirmRemove(true)}
            className="min-h-[44px] px-4 text-sm font-medium text-white/70 hover:text-white active:text-white rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-white/60 transition duration-150"
          >
            Remove photo
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmRemove}
        title="Remove this photo?"
        message="Your coach will no longer see it. Your food stays logged."
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          setConfirmRemove(false);
          onRemove?.();
        }}
        onCancel={() => setConfirmRemove(false)}
      />
    </div>,
    document.body
  );
}
