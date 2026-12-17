import { useEffect, useRef } from 'react';

const FOCUSABLE_SELECTOR =
  'button:not(:disabled):not([tabindex="-1"]), [href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), select:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])';

export function useModalDialog({
  isOpen,
  onClose,
  dialogRef,
  initialFocusRef = null,
  closeDisabled = false,
}) {
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const closeDisabledRef = useRef(closeDisabled);
  const initialFocusRefLatest = useRef(initialFocusRef);

  onCloseRef.current = onClose;
  closeDisabledRef.current = closeDisabled;
  initialFocusRefLatest.current = initialFocusRef;

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || typeof document === 'undefined') {
      return undefined;
    }

    previousFocusRef.current = document.activeElement;

    const focusTimer = window.requestAnimationFrame(() => {
      const dialogEl = dialogRef?.current;
      if (!dialogEl) return;
      const preferred = initialFocusRefLatest.current?.current;
      if (preferred && !preferred.disabled && typeof preferred.focus === 'function') {
        preferred.focus();
        return;
      }
      const firstFocusable = dialogEl.querySelector(FOCUSABLE_SELECTOR);
      if (firstFocusable && typeof firstFocusable.focus === 'function') {
        firstFocusable.focus();
      } else {
        dialogEl.focus?.();
      }
    });

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (closeDisabledRef.current) return;
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }

      if (e.key === 'Tab' && dialogRef?.current) {
        const dialogEl = dialogRef.current;
        const focusables = Array.from(dialogEl.querySelectorAll(FOCUSABLE_SELECTOR));
        if (focusables.length === 0) {
          e.preventDefault();
          dialogEl.focus?.();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (!dialogEl.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
          return;
        }

        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus();
      }
    };
  }, [isOpen, dialogRef]);
}
