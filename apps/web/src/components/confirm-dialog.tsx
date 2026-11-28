"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "./ui";

/**
 * In-app confirmation dialog (replaces window.confirm).
 * Built on the native <dialog> element: showModal() gives a real modal with
 * focus trapping, Esc to cancel and an inert background, without a library.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  icon,
  confirmLabel = "Continue",
  cancelLabel = "Cancel",
  tone = "primary",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  icon?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onCancel={(e) => {
        e.preventDefault(); // Esc: let React state close it
        onCancel();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel(); // click on the backdrop
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-line bg-surface p-0 text-fg shadow-xl backdrop:bg-black/50"
    >
      <div className="p-5">
        <div className="flex gap-3">
          {icon && <span className="mt-0.5 shrink-0 text-accent [&>svg]:size-5">{icon}</span>}
          <div className="min-w-0">
            <h2 id="confirm-title" className="text-base font-semibold">{title}</h2>
            <div className="mt-1.5 text-sm text-muted">{children}</div>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={onCancel}>{cancelLabel}</Button>
          <Button variant={tone} onClick={onConfirm} autoFocus>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
