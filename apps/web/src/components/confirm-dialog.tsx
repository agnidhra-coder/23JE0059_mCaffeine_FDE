"use client";

import type { ReactNode } from "react";
import { Modal } from "./modal";
import { Button } from "./ui";

/** In-app confirmation dialog (used instead of window.confirm). */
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
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <div className="flex gap-3">
        {icon && <span className="mt-0.5 shrink-0 text-accent [&>svg]:size-5">{icon}</span>}
        <div className="min-w-0 text-sm text-muted">{children}</div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onCancel}>{cancelLabel}</Button>
        <Button variant={tone} onClick={onConfirm} autoFocus>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
