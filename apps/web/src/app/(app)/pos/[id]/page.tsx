"use client";

import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  Info,
  Lock,
  ScanText,
  X,
} from "lucide-react";
import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { OcrPanel } from "@/components/ocr-panel";
import { PoEditor, PoReadOnly } from "@/components/po-editor";
import { useSession } from "@/components/session";
import { Alert, Button, Card, cx, StatusBadge, Textarea } from "@/components/ui";
import { api, ApiError, type PoDetail } from "@/lib/api";
import { ACTION_LABEL, formatDateTime } from "@/lib/format";

const METHOD_LABEL: Record<string, string> = {
  text_layer: "Scanned automatically from the PDF",
  ocr: "Scanned with OCR",
  manual: "Entered by hand",
};

export default function PoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [po, setPo] = useState<PoDetail | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const load = useCallback(() => {
    api<PoDetail>(`/api/pos/${id}`).then(setPo).catch(setError);
  }, [id]);
  useEffect(load, [load]);

  if (error) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Alert tone="danger" icon={<AlertCircle />}>
          {error.status === 404 || error.status === 400 ? "This PO doesn't exist, or you don't have access to it." : error.message}
        </Alert>
      </div>
    );
  }
  if (!po) return <p className="text-sm text-muted">Loading…</p>;

  const editable = po.permissions.canEdit;

  return (
    <div className="space-y-5">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold">{po.poNumber ?? "New purchase order"}</h1>
            <StatusBadge status={po.status} />
          </div>
          <p className="mt-1 text-sm text-muted">
            Created by {po.createdByName} ({po.createdBy}) · {formatDateTime(po.createdAt)}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted">
          <ScanText className="size-3.5" />
          {METHOD_LABEL[po.extractionMethod]}
        </span>
      </div>

      <Banners po={po} />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-5">
          {editable && po.extractionMethod === "manual" && po.hasFile && <OcrPanel po={po} onChange={setPo} />}
          {/* Remount the form when status or source changes (e.g. after OCR fills it). */}
          {editable ? <PoEditor key={po.id + po.status + po.extractionMethod} po={po} onChange={setPo} /> : <PoReadOnly po={po} />}
        </div>
        <aside className="space-y-5">
          {po.permissions.canDecide && <DecisionCard po={po} onChange={setPo} />}
          <ChecksCard po={po} />
          <DocumentCard po={po} />
          <HistoryCard po={po} />
        </aside>
      </div>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/pos" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
      <ArrowLeft className="size-4" /> All purchase orders
    </Link>
  );
}

function Banners({ po }: { po: PoDetail }) {
  const { isApprover } = useSession();
  return (
    <div className="space-y-3 empty:hidden">
      {po.status === "REJECTED" && (
        <Alert tone="danger" icon={<X />}>
          <span className="font-medium">Rejected:</span> {po.rejectionReason}
          {po.permissions.canEdit && <span className="block text-xs opacity-80">Fix the PO and resubmit it — no need to upload it again.</span>}
        </Alert>
      )}
      {po.status === "APPROVED" && (
        <Alert tone="ok" icon={<CheckCircle2 />}>Approved {formatDateTime(po.decidedAt)}. This PO is final and can no longer be changed.</Alert>
      )}
      {po.status === "SUBMITTED" && po.isMine && (
        <Alert icon={<Lock />}>
          Waiting for approval. The PO is locked while it is being reviewed.
          {isApprover && " You created it, so another approver has to decide it."}
        </Alert>
      )}
      {po.permissions.canEdit && po.extractionNote && (
        <Alert tone={po.extractionMethod === "manual" ? "warn" : "info"} icon={<Info />}>{po.extractionNote}</Alert>
      )}
    </div>
  );
}

function ChecksCard({ po }: { po: PoDetail }) {
  const { checks } = po;
  return (
    <Card title="Checks">
      {checks.ok && checks.warnings.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-ok"><CheckCircle2 className="size-4" /> All checks pass.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {checks.issues.map((i, n) => (
            <li key={n} className="flex gap-2 text-danger"><AlertCircle className="mt-0.5 size-4 shrink-0" />{i.message}</li>
          ))}
          {checks.warnings.map((w, n) => (
            <li key={`w${n}`} className="flex gap-2 text-warn"><Info className="mt-0.5 size-4 shrink-0" />{w}</li>
          ))}
          {checks.ok && <li className="flex gap-2 text-ok"><CheckCircle2 className="mt-0.5 size-4 shrink-0" />No blocking problems.</li>}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">Re-checked by the server on every save and on submit.</p>
    </Card>
  );
}

function DecisionCard({ po, onChange }: { po: PoDetail; onChange: (po: PoDetail) => void }) {
  const [mode, setMode] = useState<"idle" | "reject">("idle");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function decide(kind: "approve" | "reject") {
    setBusy(kind);
    setError(null);
    try {
      onChange(await api<PoDetail>(`/api/pos/${po.id}/${kind}`, { method: "POST", body: kind === "reject" ? { reason } : {} }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Your decision" className="border-accent/40">
      {error && <div className="mb-3"><Alert tone="danger" icon={<AlertCircle />}>{error}</Alert></div>}
      {!po.checks.ok && (
        <div className="mb-3"><Alert tone="warn" icon={<AlertCircle />}>The checks flag problems with this PO — see below.</Alert></div>
      )}
      {mode === "idle" ? (
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1" icon={<Check className="size-4" />} loading={busy === "approve"} disabled={!!busy} onClick={() => decide("approve")}>
            Approve
          </Button>
          <Button className="flex-1" icon={<X className="size-4" />} disabled={!!busy} onClick={() => setMode("reject")}>
            Reject
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1.5 block text-xs font-medium text-muted">Reason for rejecting (the creator will see this)</span>
            <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Rate for MC-001 should be ₹115 as per contract" autoFocus />
          </label>
          <div className="flex gap-2">
            <Button variant="danger" className="flex-1" loading={busy === "reject"} disabled={!!busy || !reason.trim()} onClick={() => decide("reject")}>
              Reject PO
            </Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => setMode("idle")}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function DocumentCard({ po }: { po: PoDetail }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    setError(null);
    setBusy(true);
    const win = window.open("", "_blank"); // open synchronously so pop-up blockers allow it
    try {
      const { url } = await api<{ url: string }>(`/api/pos/${po.id}/file`);
      if (win) win.location.href = url;
      else window.location.href = url;
    } catch (e) {
      win?.close();
      setError(e instanceof ApiError ? e.message : "Couldn't open the file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Original document">
      {po.hasFile ? (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <FileText className="size-4 shrink-0 text-muted" />
            <span className="truncate">{po.fileName}</span>
          </span>
          <Button variant="ghost" icon={<ExternalLink className="size-4" />} loading={busy} onClick={open}>Open</Button>
        </div>
      ) : (
        <p className="text-sm text-muted">No file attached.</p>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </Card>
  );
}

function HistoryCard({ po }: { po: PoDetail }) {
  return (
    <Card title={<span className="flex items-center gap-2"><History className="size-4" />History</span>}>
      <ol className="space-y-4">
        {po.history.map((h) => (
          <li key={h.id} className="relative pl-5">
            <span
              className={cx(
                "absolute left-0 top-1.5 size-2 rounded-full",
                h.action === "APPROVE" ? "bg-ok" : h.action === "REJECT" ? "bg-danger" : h.action === "CREATE" ? "bg-muted" : "bg-warn",
              )}
            />
            <div className="text-sm">
              <span className="font-medium">{ACTION_LABEL[h.action]}</span>
              <span className="text-muted"> by {h.byName} ({h.by})</span>
            </div>
            <div className="text-xs text-muted tabular">{formatDateTime(h.at)}</div>
            {h.remark && <p className="mt-1 rounded-md bg-surface-2 px-2.5 py-1.5 text-sm">{h.remark}</p>}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-muted">History can’t be edited or deleted.</p>
    </Card>
  );
}
