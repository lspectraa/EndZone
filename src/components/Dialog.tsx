import { useEffect, useRef, type ReactNode } from 'react';
import { goBack, useBackLayer } from '../lib/backStack';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Props {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** CSS selector inside the dialog to focus first. */
  initialFocus?: string;
  /** Surface class (default `panel`, the side sheet). Full-screen surfaces pass their own. */
  surface?: string;
  /** Draw the click-to-close scrim behind the surface (default true). */
  scrim?: boolean;
  /** False for a page with the app's tabs around it (the phone's Settings): focus may leave it. */
  modal?: boolean;
  /**
   * Back-stack priority (`BACK` in lib/backStack). With one, Esc and a controller's B close the
   * top layer, which may be a view inside this dialog, instead of the whole dialog.
   */
  backLayer?: number;
}

/** Modal dialog with focus trapping, Esc to close and focus return (NOTES "Accessibility"). */
export function Dialog({
  labelledBy,
  onClose,
  children,
  className = '',
  initialFocus,
  surface = 'panel',
  scrim = true,
  modal = true,
  backLayer,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useBackLayer(backLayer != null, onClose, backLayer ?? 0);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const root = ref.current;
    const first =
      (initialFocus ? root?.querySelector<HTMLElement>(initialFocus) : null) ??
      root?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => prev?.focus?.();
  }, [initialFocus]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      if (backLayer == null || !goBack()) onClose();
      return;
    }
    if (!modal || e.key !== 'Tab' || !ref.current) return;
    const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (!e.shiftKey && i === items.length - 1) {
      e.preventDefault();
      items[0]?.focus();
    }
  };

  return (
    <>
      {scrim && <div className="scrim" onClick={onClose} aria-hidden="true" />}
      <div
        ref={ref}
        role="dialog"
        aria-modal={modal ? 'true' : undefined}
        aria-labelledby={labelledBy}
        className={`${surface} ${className}`.trim()}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </>
  );
}
