"use client";

import { AlertCircle, CheckCircle2, GripVertical, Plus, Save, Send, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { api, ApiError, type Issue, type LineItem, type PoDetail } from "@/lib/api";
import { formatDate, formatMoney } from "@/lib/format";
import { Alert, Button, Card, cx, Field, Input } from "./ui";

interface FormState {
  poNumber: string;
  poDate: string; // shown and typed as DD-MM-YYYY; server parses any day-first format
  vendorName: string;
  documentTotal: string;
  lineItems: { sku: string; description: string; quantity: string; unitPrice: string; lineTotal: string }[];
}

const toForm = (po: PoDetail): FormState => ({
  poNumber: po.poNumber ?? "",
  poDate: po.poDate ? formatDate(po.poDate) : "",
  vendorName: po.vendorName ?? "",
  documentTotal: po.documentTotal ?? "",
  lineItems: po.lineItems.map((l) => ({
    sku: l.sku ?? "",
    description: l.description ?? "",
    quantity: l.quantity ?? "",
    unitPrice: l.unitPrice ?? "",
    lineTotal: l.lineTotal ?? "",
  })),
});

const EMPTY_LINE = { sku: "", description: "", quantity: "", unitPrice: "", lineTotal: "" };

/** Re-points line-level issues ("lineItems.N.field", "Line N+1: …") after rows move; null drops them. */
function remapLineIssues(issues: Issue[], map: (index: number) => number | null): Issue[] {
  return issues.flatMap((issue) => {
    const m = /^lineItems\.(\d+)\.(.+)$/.exec(issue.field);
    if (!m) return [issue];
    const to = map(Number(m[1]));
    if (to === null) return [];
    return [{ ...issue, field: `lineItems.${to}.${m[2]}`, message: issue.message.replace(/^Line \d+:/, `Line ${to + 1}:`) }];
  });
}

/**
 * Date mask: keeps digits only and shows them as DD-MM-YYYY while typing.
 * A dash is added as soon as the day or month is complete ("22" → "22-"),
 * but not while deleting, so backspace works normally. Pasting "15/11/2026"
 * or "15.11.2026" becomes "15-11-2026".
 */
export function maskDate(next: string, prev: string): string {
  const d = next.replace(/\D/g, "").slice(0, 8);
  let out = d.slice(0, 2);
  if (d.length > 2) out += "-" + d.slice(2, 4);
  if (d.length > 4) out += "-" + d.slice(4, 8);
  const typing = next.length > prev.length;
  if (typing && (d.length === 2 || d.length === 4)) out += "-";
  return out;
}

/**
 * The review form. Every value is re-validated by the server on save and
 * again on submit; failed fields come back with a field path
 * ("lineItems.2.lineTotal") and are highlighted here.
 */
export function PoEditor({ po, onChange }: { po: PoDetail; onChange: (po: PoDetail) => void }) {
  const [form, setForm] = useState<FormState>(() => toForm(po));
  const [saved, setSaved] = useState<string>(() => JSON.stringify(toForm(po)));
  const [issues, setIssues] = useState<Issue[]>(po.checks.issues);
  const [busy, setBusy] = useState<"save" | "submit" | null>(null);
  const [message, setMessage] = useState<{ tone: "danger" | "ok"; text: string } | null>(null);

  const dirty = JSON.stringify(form) !== saved;
  const byField = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of issues) if (!m.has(i.field)) m.set(i.field, i.message);
    return m;
  }, [issues]);
  // "Required" is only shown inline after the user has tried to save/submit;
  // before that, the Checks panel lists what's missing without a wall of red.
  const [attempted, setAttempted] = useState(po.status === "REJECTED");
  const err = (field: string) => {
    const issue = issues.find((i) => i.field === field);
    if (!issue || (issue.code === "required" && !attempted)) return undefined;
    return byField.get(field);
  };

  const setHeader = (k: keyof Omit<FormState, "lineItems">, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const setLine = (i: number, k: keyof FormState["lineItems"][number], v: string) =>
    setForm((f) => ({ ...f, lineItems: f.lineItems.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));

  // ── Row operations. Line errors are keyed by row index ("lineItems.2.lineTotal"),
  //    so they're remapped whenever rows move, so highlights stay on the right row.
  const focusRow = (i: number, selector: string) =>
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-line="${i}"] ${selector}`)?.focus());

  function moveLine(from: number, to: number) {
    if (from === to || to < 0 || to >= form.lineItems.length) return;
    setForm((f) => {
      const lines = [...f.lineItems];
      const [row] = lines.splice(from, 1);
      lines.splice(to, 0, row);
      return { ...f, lineItems: lines };
    });
    setIssues((list) =>
      remapLineIssues(list, (j) => {
        if (j === from) return to;
        if (from < to && j > from && j <= to) return j - 1;
        if (from > to && j >= to && j < from) return j + 1;
        return j;
      }),
    );
  }

  function insertLine(at: number) {
    setForm((f) => {
      const lines = [...f.lineItems];
      lines.splice(at, 0, { ...EMPTY_LINE });
      return { ...f, lineItems: lines };
    });
    setIssues((list) => remapLineIssues(list, (j) => (j >= at ? j + 1 : j)));
    focusRow(at, "input");
  }

  function removeLine(at: number) {
    setForm((f) => ({ ...f, lineItems: f.lineItems.filter((_, j) => j !== at) }));
    setIssues((list) => remapLineIssues(list, (j) => (j === at ? null : j > at ? j - 1 : j)));
  }

  // ── Drag to reorder (pointer events). While dragging, the grabbed row follows
  //    the cursor (translateY) and the rows it passes slide out of the way with a
  //    transition, opening a gap where it will land. The array is reordered once,
  //    on release, so nothing jumps mid-drag.
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; settling?: boolean } | null>(null);
  const SETTLE_MS = 150;
  const dragGeo = useRef<{ startY: number; tops: number[]; heights: number[] } | null>(null);

  function startDrag(e: React.PointerEvent<HTMLButtonElement>, i: number) {
    if (e.button !== 0 || drag) return; // ignore while a previous row is still settling
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rows = [...document.querySelectorAll<HTMLElement>("tr[data-line]")];
    const rects = rows.map((r) => r.getBoundingClientRect());
    dragGeo.current = { startY: e.clientY, tops: rects.map((r) => r.top), heights: rects.map((r) => r.height) };
    setDrag({ from: i, to: i, dy: 0 });
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";
  }

  function onDragMove(e: React.PointerEvent<HTMLButtonElement>) {
    const g = dragGeo.current;
    if (!drag || !g || drag.settling) return;
    const { from } = drag;
    const last = g.tops.length - 1;
    // Keep the row inside the table.
    const minDy = g.tops[0] - g.tops[from];
    const maxDy = g.tops[last] + g.heights[last] - (g.tops[from] + g.heights[from]);
    const dy = Math.max(minDy, Math.min(maxDy, e.clientY - g.startY));
    // Target slot: the dragged row's leading edge has passed a neighbour's middle
    // (bottom edge when moving down, top edge when moving up). Using the edge, not
    // the centre, keeps the first/last slots reachable at the clamp limits.
    const top = g.tops[from] + dy;
    const bottom = top + g.heights[from];
    const mid = (j: number) => g.tops[j] + g.heights[j] / 2;
    let to = from;
    for (let j = from + 1; j <= last; j++) if (bottom > mid(j)) to = j;
    for (let j = from - 1; j >= 0; j--) if (top < mid(j)) to = j;
    setDrag({ from, to, dy });
  }

  function endDrag() {
    const g = dragGeo.current;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (!drag || !g || drag.settling) return;
    const { from, to } = drag;
    // Settle: glide the row from where it was dropped into its slot, then commit the new order.
    const slotDy =
      to > from
        ? g.heights.slice(from + 1, to + 1).reduce((s, h) => s + h, 0)
        : -g.heights.slice(to, from).reduce((s, h) => s + h, 0);
    setDrag({ from, to, dy: slotDy, settling: true });
    setTimeout(() => {
      if (to !== from) moveLine(from, to);
      dragGeo.current = null;
      setDrag(null); // rows render in their new order with no offsets; visually identical, so nothing jumps
    }, SETTLE_MS);
  }

  /** How far row i is shifted while another row is dragged across it. */
  function rowOffset(i: number): number {
    const g = dragGeo.current;
    if (!drag || !g) return 0;
    if (i === drag.from) return drag.dy; // the grabbed row follows the cursor
    const h = g.heights[drag.from]; // others shift by the grabbed row's height
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -h;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return h;
    return 0;
  }

  const body = () => ({
    ...form,
    lineItems: form.lineItems.filter((l) => Object.values(l).some((v) => v.trim() !== "")),
  });

  async function save(): Promise<PoDetail | null> {
    try {
      const updated = await api<PoDetail>(`/api/pos/${po.id}`, { method: "PUT", body: body() });
      const next = toForm(updated);
      setForm(next);
      setSaved(JSON.stringify(next));
      setIssues(updated.checks.issues);
      onChange(updated);
      return updated;
    } catch (e) {
      handleError(e);
      return null;
    }
  }

  function handleError(e: unknown) {
    if (e instanceof ApiError) {
      if (e.issues.length) setIssues(e.issues);
      setMessage({ tone: "danger", text: e.message });
    } else {
      setMessage({ tone: "danger", text: "Something went wrong. Please try again." });
    }
  }

  async function onSave() {
    setBusy("save");
    setAttempted(true);
    setMessage(null);
    const updated = await save();
    if (updated) {
      setMessage(
        updated.checks.ok
          ? { tone: "ok", text: "Saved. All checks pass — you can submit for approval." }
          : { tone: "danger", text: "Saved. Fix the highlighted fields before submitting." },
      );
    }
    setBusy(null);
  }

  async function onSubmit() {
    setBusy("submit");
    setAttempted(true);
    setMessage(null);
    try {
      const latest = dirty ? await save() : po;
      if (!latest) return;
      const submitted = await api<PoDetail>(`/api/pos/${po.id}/submit`, { method: "POST" });
      onChange(submitted);
    } catch (e) {
      handleError(e);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <Card title="PO details">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="PO number" error={err("poNumber")}>
            <Input value={form.poNumber} invalid={!!err("poNumber")} onChange={(e) => setHeader("poNumber", e.target.value)} placeholder="e.g. PO-2026-001" />
          </Field>
          <Field label="PO date (DD-MM-YYYY)" error={err("poDate")}>
            <Input
              value={form.poDate}
              invalid={!!err("poDate")}
              onChange={(e) => setHeader("poDate", maskDate(e.target.value, form.poDate))}
              placeholder="DD-MM-YYYY"
              inputMode="numeric"
              maxLength={10}
            />
          </Field>
          <Field label="Vendor" error={err("vendorName")}>
            <Input value={form.vendorName} invalid={!!err("vendorName")} onChange={(e) => setHeader("vendorName", e.target.value)} placeholder="e.g. ABC Industries" />
          </Field>
          <Field label="PO total (₹)" error={err("documentTotal")}>
            <Input
              value={form.documentTotal}
              invalid={!!err("documentTotal")}
              onChange={(e) => setHeader("documentTotal", e.target.value)}
              placeholder="e.g. 124500.00"
              className="tabular text-right"
            />
          </Field>
        </div>
      </Card>

      <Card
        title={`Line items (${form.lineItems.length})`}
        actions={
          <Button variant="ghost" icon={<Plus className="size-4" />} onClick={() => insertLine(form.lineItems.length)}>
            Add line
          </Button>
        }
      >
        {form.lineItems.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">No line items. Add them from the PDF, or submit without them (the total can’t be cross-checked then).</p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4 pb-3">
            <table className="w-full min-w-[800px] text-sm">
              <thead className="text-left text-xs text-muted">
                <tr>
                  <th className="w-10 pb-2 font-medium">#</th>
                  <th className="w-36 pb-2 font-medium">SKU</th>
                  <th className="pb-2 font-medium">Description</th>
                  <th className="w-28 pb-2 text-right font-medium">Qty</th>
                  <th className="w-36 pb-2 text-right font-medium">Unit price (₹)</th>
                  <th className="w-40 pb-2 text-right font-medium">Line total (₹)</th>
                  <th className="w-20 pb-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {form.lineItems.map((l, i) => {
                  const rowErrors = (["quantity", "unitPrice", "lineTotal"] as const).map((k) => err(`lineItems.${i}.${k}`)).filter(Boolean);
                  return (
                    <tr
                      key={i}
                      data-line={i}
                      style={drag ? { transform: `translateY(${rowOffset(i)}px)` } : undefined}
                      className={cx(
                        "group relative align-top",
                        // Other rows glide out of the way; the grabbed row tracks the cursor with no lag.
                        drag && drag.from !== i && "transition-transform duration-200 ease-out",
                        drag?.from === i && drag.settling && "transition-transform duration-150 ease-out",
                        drag?.from === i && "z-20 bg-surface shadow-lg outline outline-1 outline-accent/40",
                      )}
                    >
                      <td className="pt-2 text-muted tabular">{i + 1}</td>
                      <td className="py-1 pr-2"><Input value={l.sku} onChange={(e) => setLine(i, "sku", e.target.value)} /></td>
                      <td className="py-1 pr-2">
                        <Input value={l.description} onChange={(e) => setLine(i, "description", e.target.value)} />
                        {rowErrors.map((m) => <p key={m} className="mt-1 text-xs text-danger">{m}</p>)}
                      </td>
                      {(["quantity", "unitPrice", "lineTotal"] as const).map((k) => (
                        <td key={k} className="py-1 pr-2">
                          <Input value={l[k]} invalid={!!err(`lineItems.${i}.${k}`)} onChange={(e) => setLine(i, k, e.target.value)} className="tabular text-right" />
                        </td>
                      ))}
                      <td className="py-1">
                        <div className="flex items-center">
                          <button
                            type="button"
                            aria-label={`Remove line ${i + 1}`}
                            onClick={() => removeLine(i)}
                            className="inline-flex size-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-danger"
                          >
                            <Trash2 className="size-4" />
                          </button>
                          {/* Drag handle: drag to reorder, or focus it and use ↑ / ↓. */}
                          <button
                            type="button"
                            data-handle
                            aria-label={`Move line ${i + 1} (drag, or use the up and down arrow keys)`}
                            title="Drag to reorder"
                            onPointerDown={(e) => startDrag(e, i)}
                            onPointerMove={onDragMove}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            onKeyDown={(e) => {
                              const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null;
                              if (to === null || to < 0 || to >= form.lineItems.length) return;
                              e.preventDefault();
                              moveLine(i, to);
                              focusRow(to, "[data-handle]");
                            }}
                            className="inline-flex size-9 cursor-grab touch-none items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg active:cursor-grabbing"
                          >
                            <GripVertical className="size-4" />
                          </button>
                        </div>
                        {/* Insert a line below this one — appears on hover / keyboard focus. */}
                        <button
                          type="button"
                          aria-label={`Add a line below line ${i + 1}`}
                          title="Add a line below"
                          onClick={() => insertLine(i + 1)}
                          className={cx("absolute -bottom-3 left-1/2 z-10 inline-flex size-6 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-surface text-muted opacity-0 shadow-sm transition-opacity hover:border-accent hover:text-accent focus-visible:opacity-100", drag ? "pointer-events-none" : "group-hover:opacity-100")}
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Totals po={po} dirty={dirty} />
      </Card>

      {message && (
        <Alert tone={message.tone} icon={message.tone === "ok" ? <CheckCircle2 /> : <AlertCircle />}>
          {message.text}
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {dirty && <span className="mr-auto text-xs text-muted">Unsaved changes</span>}
        <Button icon={<Save className="size-4" />} loading={busy === "save"} disabled={!!busy || !dirty} onClick={onSave}>
          Save & check
        </Button>
        <Button variant="primary" icon={<Send className="size-4" />} loading={busy === "submit"} disabled={!!busy} onClick={onSubmit}>
          {po.status === "REJECTED" ? "Resubmit for approval" : "Submit for approval"}
        </Button>
      </div>
    </div>
  );
}

/** Server-calculated totals for the last saved version. */
function Totals({ po, dirty }: { po: PoDetail; dirty: boolean }) {
  const { checks } = po;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-x-8 gap-y-2 border-t border-line pt-4 text-sm">
      {dirty && <span className="mr-auto text-xs text-muted">Totals below are for the last saved version.</span>}
      <div className="text-right">
        <div className="text-xs text-muted">Sum of line totals</div>
        <div className="tabular font-medium">{checks.lineItemsChecked ? formatMoney(checks.calculatedTotal) : "—"}</div>
      </div>
      <div className="text-right">
        <div className="text-xs text-muted">PO total</div>
        <div className="tabular font-medium">{formatMoney(po.documentTotal)}</div>
      </div>
      <div
        className={cx(
          "rounded-full px-2.5 py-0.5 text-xs font-medium",
          checks.totalsMatch === true && "bg-ok-soft text-ok",
          checks.totalsMatch === false && "bg-danger-soft text-danger",
          checks.totalsMatch === null && "bg-surface-2 text-muted",
        )}
      >
        {checks.totalsMatch === true ? "Totals match" : checks.totalsMatch === false ? "Totals don't match" : "Line items not checked"}
      </div>
    </div>
  );
}

/** Read-only view once the PO is SUBMITTED / APPROVED, or for approvers. */
export function PoReadOnly({ po }: { po: PoDetail }) {
  return (
    <div className="space-y-5">
      <Card title="PO details">
        <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <Item label="PO number" value={po.poNumber} />
          <Item label="PO date" value={formatDate(po.poDate)} />
          <Item label="Vendor" value={po.vendorName} />
          <Item label="PO total" value={formatMoney(po.documentTotal)} />
        </dl>
      </Card>
      <Card title={`Line items (${po.lineItems.length})`}>
        {po.lineItems.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted">No line items.</p>
        ) : (
          <div className="-mx-4 overflow-x-auto px-4">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="w-10 pb-2 font-medium">#</th>
                  <th className="pb-2 font-medium">SKU</th>
                  <th className="pb-2 font-medium">Description</th>
                  <th className="pb-2 text-right font-medium">Qty</th>
                  <th className="pb-2 text-right font-medium">Unit price</th>
                  <th className="pb-2 text-right font-medium">Line total</th>
                </tr>
              </thead>
              <tbody>
                {po.lineItems.map((l: LineItem, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="py-2.5 text-muted tabular">{i + 1}</td>
                    <td className="py-2.5">{l.sku ?? "—"}</td>
                    <td className="py-2.5">{l.description ?? "—"}</td>
                    <td className="tabular py-2.5 text-right">{l.quantity ?? "—"}</td>
                    <td className="tabular py-2.5 text-right">{formatMoney(l.unitPrice)}</td>
                    <td className="tabular py-2.5 text-right">{formatMoney(l.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Totals po={po} dirty={false} />
      </Card>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-medium tabular">{value ?? "—"}</dd>
    </div>
  );
}
