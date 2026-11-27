"use client";

import { AlertCircle, FileText, Inbox, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useSession } from "@/components/session";
import { Alert, Button, cx, StatusBadge } from "@/components/ui";
import { UploadButton } from "@/components/upload-button";
import { api, ApiError, type PoStatus, type PoSummary } from "@/lib/api";
import { formatDate, formatDateTime, formatMoney, STATUS_LABEL } from "@/lib/format";

type Scope = "mine" | "review";
const STATUSES: (PoStatus | "ALL")[] = ["ALL", "DRAFT", "SUBMITTED", "APPROVED", "REJECTED"];

export default function PoListPage() {
  return (
    <Suspense>
      <PoList />
    </Suspense>
  );
}

function PoList() {
  const { isCreator, isApprover } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const scope: Scope = (params.get("scope") as Scope) ?? (isCreator ? "mine" : "review");
  const status = (params.get("status") as PoStatus | null) ?? "ALL";

  const [items, setItems] = useState<PoSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    const q = new URLSearchParams({ scope });
    if (status !== "ALL") q.set("status", status);
    api<{ items: PoSummary[] }>(`/api/pos?${q}`)
      .then((r) => setItems(r.items))
      .catch((e: ApiError) => setError(e.message));
  }, [scope, status]);

  useEffect(() => {
    setItems(null);
    load();
  }, [load]);

  const go = (next: { scope?: Scope; status?: string }) => {
    const q = new URLSearchParams({ scope: next.scope ?? scope });
    const s = next.status ?? status;
    if (s !== "ALL") q.set("status", s);
    router.replace(`/pos?${q}`);
  };

  const waiting = scope === "review" && items ? items.filter((p) => p.status === "SUBMITTED" && !p.isMine).length : 0;
  const statuses = scope === "review" ? STATUSES.filter((s) => s !== "DRAFT") : STATUSES;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Purchase orders</h1>
          <p className="mt-1 text-sm text-muted">
            {scope === "mine"
              ? "POs you have uploaded. Fix anything flagged, then submit for approval."
              : waiting
                ? `${waiting} PO${waiting === 1 ? "" : "s"} waiting for your decision.`
                : "POs submitted by all creators."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" icon={<RefreshCw className="size-4" />} onClick={load}>Refresh</Button>
          {isCreator && <UploadButton onError={setUploadError} />}
        </div>
      </div>

      {uploadError && <Alert tone="danger" icon={<AlertCircle />}>{uploadError}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <nav className="flex gap-1">
          {isCreator && <Tab active={scope === "mine"} onClick={() => go({ scope: "mine", status: "ALL" })}>My POs</Tab>}
          {isApprover && <Tab active={scope === "review"} onClick={() => go({ scope: "review", status: "ALL" })}>Review queue</Tab>}
        </nav>
        <div className="flex flex-wrap gap-1 pb-2">
          {statuses.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => go({ status: s })}
              className={cx(
                "rounded-full px-3 py-1 text-xs font-medium",
                status === s ? "bg-fg text-bg" : "text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {s === "ALL" ? "All" : STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>

      {error && <Alert tone="danger" icon={<AlertCircle />}>{error}</Alert>}

      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted">
            <tr>
              <th className="px-4 py-2.5 font-medium">PO number</th>
              <th className="px-4 py-2.5 font-medium">Vendor</th>
              <th className="px-4 py-2.5 font-medium">PO date</th>
              <th className="px-4 py-2.5 text-right font-medium">Total</th>
              <th className="px-4 py-2.5 text-right font-medium">Lines</th>
              {scope === "review" && <th className="px-4 py-2.5 font-medium">Created by</th>}
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium">{scope === "review" ? "Submitted" : "Last updated"}</th>
            </tr>
          </thead>
          <tbody>
            {items === null && !error && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-muted">Loading…</td></tr>
            )}
            {items?.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-14 text-center text-muted">
                  <Inbox className="mx-auto mb-2 size-6" />
                  {scope === "mine" ? "No POs yet. Upload a PO PDF to get started." : "Nothing here right now."}
                </td>
              </tr>
            )}
            {items?.map((p) => (
              <tr key={p.id} className="border-b border-line last:border-0 hover:bg-surface-2">
                <td className="px-4 py-3">
                  <Link href={`/pos/${p.id}`} className="flex items-center gap-2 font-medium hover:text-accent">
                    <FileText className="size-4 text-muted" />
                    {p.poNumber ?? <span className="italic text-muted">No PO number yet</span>}
                  </Link>
                </td>
                <td className="px-4 py-3">{p.vendorName ?? <span className="text-muted">—</span>}</td>
                <td className="tabular px-4 py-3">{formatDate(p.poDate)}</td>
                <td className="tabular px-4 py-3 text-right">{formatMoney(p.documentTotal)}</td>
                <td className="tabular px-4 py-3 text-right text-muted">{p.lineCount}</td>
                {scope === "review" && (
                  <td className="px-4 py-3">
                    {p.createdBy}
                    {p.isMine && <span className="ml-1.5 text-xs text-muted">(you)</span>}
                  </td>
                )}
                <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                <td className="tabular px-4 py-3 text-muted">{formatDateTime(scope === "review" ? p.submittedAt : p.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
        active ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}
