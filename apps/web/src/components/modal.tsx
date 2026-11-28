"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "./ui";

/**
 * Shared modal shell on the native <dialog> element: showModal() gives focus
 * trapping, Esc to close and an inert background without a library.
 * `dismissable={false}` blocks Esc / backdrop / ✕ while work is in progress.
 */
export function Modal({
  open,
  title,
  onClose,
  dismissable = true,
  className,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  dismissable?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // Esc: React state decides
        if (dismissable) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && dismissable) onClose(); // backdrop click
      }}
      className={cx(
        "m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50",
        className,
      )}
    >
      {open && (
        <div className="p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 id={titleId} className="text-base font-semibold">{title}</h2>
            {dismissable && (
              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="-m-1 inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
