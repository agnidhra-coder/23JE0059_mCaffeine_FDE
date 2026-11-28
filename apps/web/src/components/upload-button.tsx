"use client";

import { AlertCircle, FileText, FileUp, Loader2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { ApiError, uploadPo } from "@/lib/api";
import { Modal } from "./modal";
import { Alert, Button, cx } from "./ui";

const MAX_BYTES = 5 * 1024 * 1024;

/**
 * "Upload PO PDF" → dialog with a drop area. Dropping a PDF, or clicking the
 * area to pick one, uploads it and opens the new DRAFT. Type and size are
 * checked here for a quick message and again on the server.
 */
export function UploadButton() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = !!stage;

  function close() {
    if (busy) return;
    setOpen(false);
    setFile(null);
    setError(null);
    setDragging(false);
  }

  async function handle(f: File | undefined) {
    if (input.current) input.current.value = "";
    if (!f || busy) return;
    setError(null);
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) {
      return setError("Please choose a PDF file.");
    }
    if (f.size > MAX_BYTES) return setError("That PDF is larger than 5 MB.");

    setFile(f);
    setStage("Uploading…");
    const t = setTimeout(() => setStage("Reading the PDF…"), 1500);
    try {
      const po = await uploadPo(f);
      router.push(`/pos/${po.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Upload failed. Please try again.");
      setStage(null);
      setFile(null);
    } finally {
      clearTimeout(t);
    }
  }

  const onDrag = (e: DragEvent, over: boolean) => {
    e.preventDefault(); // allow dropping (and stop the browser opening the file)
    if (!busy) setDragging(over);
  };

  return (
    <>
      <Button variant="primary" icon={<Upload className="size-4" />} onClick={() => setOpen(true)}>
        Upload PO PDF
      </Button>

      <Modal open={open} title="Upload a PO" onClose={close} dismissable={!busy} className="max-w-lg">
        <input
          ref={input}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          onChange={(e) => handle(e.target.files?.[0])}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => onDrag(e, true)}
          onDragEnter={(e) => onDrag(e, true)}
          onDragLeave={(e) => onDrag(e, false)}
          onDrop={(e) => {
            onDrag(e, false);
            handle(e.dataTransfer.files?.[0]);
          }}
          className={cx(
            "flex w-full flex-col items-center justify-center gap-3 rounded-lg border px-6 py-10 text-center transition-colors",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait",
            dragging ? "border-accent bg-accent/10" : "border-line bg-surface-2 hover:border-accent/60",
          )}
        >
          {busy ? (
            <>
              <Loader2 className="size-8 animate-spin text-accent" />
              <span className="text-sm font-medium">{stage}</span>
              {file && (
                <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted">
                  <FileText className="size-3.5 shrink-0" />
                  <span className="truncate">{file.name}</span>
                </span>
              )}
            </>
          ) : (
            <>
              <FileUp className={cx("size-8", dragging ? "text-accent" : "text-muted")} />
              <span className="text-sm font-medium">
                {dragging ? "Drop to upload" : "Drag a PO PDF here, or click to choose"}
              </span>
              <span className="text-xs text-muted">PDF only, up to 5 MB. Details are read and checked automatically.</span>
            </>
          )}
        </button>

        {error && (
          <div className="mt-3">
            <Alert tone="danger" icon={<AlertCircle />}>{error}</Alert>
          </div>
        )}
      </Modal>
    </>
  );
}
