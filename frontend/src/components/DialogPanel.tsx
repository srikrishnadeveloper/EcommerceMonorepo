import React, { useEffect, useRef } from 'react';

/**
 * Dialog behavior for conditionally-rendered modals (WCAG dialog pattern):
 * Escape invokes onClose, focus moves into the panel on mount, and focus
 * returns to the previously focused element on unmount. Hand-rolled modals
 * almost never implement any of the three — keyboard users end up stranded
 * on the page underneath the modal.
 */
export function DialogPanel({
  onClose,
  label,
  className = '',
  children,
}: {
  onClose: () => void;
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Callers pass inline closures with a new identity every render — depending
  // on `onClose` re-ran this effect on every keystroke, yanking focus back to
  // the panel's first focusable element mid-typing and making every consumer
  // modal untypeable (surfaced by the browser-driven account-management lane).
  // Mount-only effect; the escape handler reads the latest close through a ref.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const restore = document.activeElement as HTMLElement | null;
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
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      restore?.focus?.();
    };
  }, []);

  return (
    <div role="dialog" aria-modal="true" aria-label={label} ref={ref} tabIndex={-1} className={className}>
      {children}
    </div>
  );
}

export default DialogPanel;
