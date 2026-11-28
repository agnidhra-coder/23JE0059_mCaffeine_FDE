"use client";

import { AlertCircle, ScanText } from "lucide-react";
import { useState } from "react";
import { api, ApiError, type PoDetail } from "@/lib/api";
import { ConfirmDialog } from "./confirm-dialog";
import { Alert, Button } from "./ui";

/**
 * Offered only when the server couldn't read the PDF's text layer. Runs OCR
 * in the browser, sends the recognised words to POST /api/pos/:id/ocr, and the
 * server fills the form using the same parser and checks as a digital PDF.
 */
export function OcrPanel({ po, onChange }: { po: PoDetail; onChange: (po: PoDetail) => void }) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [confirming, setConfirming] = useState(false);

  const hasValues = !!(po.poNumber || po.vendorName || po.documentTotal || po.lineItems.length);

  async function run() {
    setConfirming(false);
    setError(null);
    setProgress("Preparing…");
    try {
      const { url } = await api<{ url: string }>(`/api/pos/${po.id}/file`);
      const { ocrPdf } = await import("@/lib/ocr");
      const pages = await ocrPdf(url, setProgress);
      setProgress("Checking the result…");
      onChange(await api<PoDetail>(`/api/pos/${po.id}/ocr`, { method: "POST", body: { pages } }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "OCR failed in this browser. Please type the details by hand.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-line bg-surface px-4 py-3">
      <ScanText className="size-5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">Read this PDF with OCR</p>
        <p className="text-xs text-muted">
          {progress ?? "Reads the page image in your browser — usually a few seconds (the first run downloads the OCR engine). Every value still goes through the checks, and you review it before submitting."}
        </p>
        {error && <div className="mt-2"><Alert tone="danger" icon={<AlertCircle />}>{error}</Alert></div>}
      </div>
      <Button variant="primary" icon={<ScanText className="size-4" />} loading={!!progress} onClick={() => (hasValues ? setConfirming(true) : run())}>
        {progress ? "Reading…" : "Run OCR"}
      </Button>
      <ConfirmDialog
        open={confirming}
        title="Replace the saved values?"
        icon={<ScanText />}
        confirmLabel="Run OCR"
        onConfirm={run}
        onCancel={() => setConfirming(false)}
      >
        This PO already has values saved. OCR will replace the PO details and all line items with what it reads from the PDF.
      </ConfirmDialog>
    </div>
  );
}
