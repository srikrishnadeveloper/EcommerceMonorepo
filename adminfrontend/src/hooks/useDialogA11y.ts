import { useEffect, useRef } from 'react';

/**
 * Dialog behavior hand-rolled modals almost always miss (WCAG 2.4.3 / dialog pattern):
 *  - Escape closes the dialog
 *  - focus moves into the dialog when it opens (first focusable element)
 *  - focus returns to the previously focused element when it closes
 *
 * Usage: const ref = useDialogA11y(isOpen, onClose); attach ref to the inner panel.
 */
export function useDialogA11y<T extends HTMLElement>(isOpen: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    restoreRef.current = document.activeElement as HTMLElement | null;

    const frame = requestAnimationFrame(() => {
      const panel = ref.current;
      if (!panel) return;
      const focusable = panel.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      (focusable || panel).focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      restoreRef.current?.focus?.();
      restoreRef.current = null;
    };
  }, [isOpen, onClose]);

  return ref;
}
