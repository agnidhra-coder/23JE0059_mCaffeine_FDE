"use client";

import { AlertCircle, ArrowDown, ArrowUp, FileText, Inbox, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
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
  const [toDelete, setToDelete] = useState<PoSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    setError(null);
    const q = new URLSearchParams({ scope });
    if (status !== "ALL") q.set("status", status);
    return api<{ items: PoSummary[] }>(`/api/pos?${q}`)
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

  // Sorting happens in the browser (the list is already loaded, max 500 rows).
  // Default: newest Submitted (review queue) / Last updated (My POs) first.
  const timeKey: SortKey = scope === "review" ? "submittedAt" : "updatedAt";
  const [sortState, setSortState] = useState<{ scope: Scope; key: SortKey; dir: SortDir } | null>(null);
  const sort = sortState?.scope === scope ? sortState : { scope, key: timeKey, dir: "desc" as SortDir };
  const toggleSort = (key: SortKey) =>
    setSortState({ scope, key, dir: sort.key === key ? (sort.dir === "asc" ? "desc" : "asc") : "asc" });
  const sorted = useMemo(() => (items ? sortPos(items, sort.key, sort.dir) : null), [items, sort.key, sort.dir]);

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
          <RefreshButton onRefresh={load} />
          {isCreator && <UploadButton />}
        </div>
      </div>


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
              <SortHeader k="poNumber" sort={sort} onSort={toggleSort}>PO number</SortHeader>
              <SortHeader k="vendorName" sort={sort} onSort={toggleSort}>Vendor</SortHeader>
              <SortHeader k="poDate" sort={sort} onSort={toggleSort}>PO date</SortHeader>
              <SortHeader k="documentTotal" sort={sort} onSort={toggleSort} align="right">Total</SortHeader>
              <SortHeader k="lineCount" sort={sort} onSort={toggleSort} align="right">Lines</SortHeader>
              {scope === "review" && <SortHeader k="createdBy" sort={sort} onSort={toggleSort}>Created by</SortHeader>}
              <SortHeader k="status" sort={sort} onSort={toggleSort}>Status</SortHeader>
              <SortHeader k={timeKey} sort={sort} onSort={toggleSort}>{scope === "review" ? "Submitted" : "Last updated"}</SortHeader>
              {scope === "mine" && <th className="w-12 px-2 py-2.5"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {items === null && !error && (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-muted">Loading…</td></tr>
            )}
            {items?.length === 0 && (
              <tr>
                <td colSpan={9} className="px-4 py-14 text-center text-muted">
                  <Inbox className="mx-auto mb-2 size-6" />
                  {scope === "mine" ? "No POs yet. Upload a PO PDF to get started." : "Nothing here right now."}
                </td>
              </tr>
            )}
            {sorted?.map((p) => (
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
                {scope === "mine" && (
                  <td className="px-2 py-1.5 text-right">
                    {p.canDelete && (
                      <button
                        type="button"
                        aria-label={`Delete draft ${p.poNumber ?? "(no PO number)"}`}
                        title="Delete draft"
                        onClick={() => setToDelete(p)}
                        className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-danger-soft hover:text-danger"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={!!toDelete}
        title="Delete this draft?"
        icon={<Trash2 />}
        tone="danger"
        confirmLabel={deleting ? "Deleting" : "Delete draft"}
        loading={deleting}
        onCancel={() => !deleting && setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete || deleting) return;
          setDeleting(true);
          try {
            await api(`/api/pos/${toDelete.id}`, { method: "DELETE" });
            setItems((list) => list?.filter((p) => p.id !== toDelete.id) ?? null);
            setToDelete(null);
          } catch (e) {
            setError(e instanceof ApiError ? e.message : "Couldn't delete the draft.");
            setToDelete(null);
          } finally {
            setDeleting(false);
          }
        }}
      >
        <strong className="text-fg">{toDelete?.poNumber ?? "This draft"}</strong> and its uploaded PDF will be deleted permanently.
        This can&apos;t be undone. Only drafts that were never submitted can be deleted.
      </ConfirmDialog>
    </div>
  );
}

type SortKey = "poNumber" | "vendorName" | "poDate" | "documentTotal" | "lineCount" | "createdBy" | "status" | "submittedAt" | "updatedAt";
type SortDir = "asc" | "desc";

const STATUS_ORDER: Record<PoStatus, number> = { DRAFT: 0, SUBMITTED: 1, APPROVED: 2, REJECTED: 3 };
const text = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Empty values always go last, whichever direction. */
function sortPos(items: PoSummary[], key: SortKey, dir: SortDir): PoSummary[] {
  const value = (p: PoSummary): string | number | null => {
    switch (key) {
      case "documentTotal": return p.documentTotal === null ? null : Number(p.documentTotal);
      case "lineCount": return p.lineCount;
      case "status": return STATUS_ORDER[p.status];
      case "submittedAt": return p.submittedAt ? Date.parse(p.submittedAt) : null;
      case "updatedAt": return Date.parse(p.updatedAt);
      default: return p[key] ?? null; // poNumber, vendorName, poDate (ISO sorts as text), createdBy
    }
  };
  const sign = dir === "asc" ? 1 : -1;
  return [...items].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    const c = typeof va === "number" && typeof vb === "number" ? va - vb : text.compare(String(va), String(vb));
    return c * sign;
  });
}

function SortHeader({
  k, sort, onSort, align = "left", children,
}: { k: SortKey; sort: { key: SortKey; dir: SortDir }; onSort: (k: SortKey) => void; align?: "left" | "right"; children: React.ReactNode }) {
  const active = sort.key === k;
  const Icon = sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className="px-4 py-2.5 font-medium" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      {/* Arrow only on the active column: after the label, or before it on right-aligned (number) columns. */}
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cx(
          "inline-flex items-center gap-1 hover:text-fg",
          align === "right" && "w-full flex-row-reverse",
          active && "text-fg",
        )}
      >
        {children}
        {/* Always rendered so the column keeps its width; hidden unless this column is sorted. */}
        <Icon aria-hidden className={cx("size-3.5 shrink-0", !active && "invisible")} />
      </button>
    </th>
  );
}

/** Refresh → Refreshing (icon spins) → Refreshed (icon still) → back to Refresh. */
function RefreshButton({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  const [state, setState] = useState<"idle" | "refreshing" | "refreshed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  async function run() {
    if (timer.current) clearTimeout(timer.current);
    setState("refreshing");
    // Spin for at least 600 ms so a fast response still reads as "refreshing".
    await Promise.all([onRefresh(), new Promise((r) => setTimeout(r, 600))]);
    setState("refreshed");
    timer.current = setTimeout(() => setState("idle"), 2000);
  }

  return (
    <Button
      variant="ghost"
      disabled={state === "refreshing"}
      onClick={run}
      aria-live="polite"
      icon={<RefreshCw className={cx("size-4", state === "refreshing" && "animate-spin")} />}
      className="min-w-32 justify-start disabled:opacity-100"
    >
      {state === "refreshing" ? "Refreshing" : state === "refreshed" ? "Refreshed" : "Refresh"}
    </Button>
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
