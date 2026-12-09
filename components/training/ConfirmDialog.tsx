/**
 * The app's ConfirmDialog, drawn at the page root like every training layer
 * (see Portal), so it shows above an open sheet instead of under it.
 */

import React from 'react';
import BaseConfirmDialog from '@/components/ui/ConfirmDialog';
import Portal from './Portal';

export default function ConfirmDialog(props: React.ComponentProps<typeof BaseConfirmDialog>) {
  if (!props.open) return null;
  return (
    <Portal>
      <BaseConfirmDialog {...props} />
    </Portal>
  );
}
