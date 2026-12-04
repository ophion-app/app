import { flip, offset, shift, useFloating } from '@floating-ui/react-native';
import { useState } from 'react';

export type AnchoredPlacement = 'bottom-start' | 'bottom-end';

export function useAnchoredSurface(placement: AnchoredPlacement = 'bottom-start') {
  const [open, setOpen] = useState(false);
  const { refs, floatingStyles } = useFloating({
    placement,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  });

  return {
    open,
    setOpen,
    referenceRef: refs.setReference,
    floatingRef: refs.setFloating,
    floatingStyles,
  };
}
