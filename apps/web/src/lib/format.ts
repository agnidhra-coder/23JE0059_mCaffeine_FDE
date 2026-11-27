// Display helpers. The API stores ISO dates and decimal-string money; the UI
// shows DD-MM-YYYY and Indian digit grouping (₹1,24,500.00).

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}-${m}-${y}`;
}

export function formatDateTime(ts: string | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "124500.00" → "₹1,24,500.00" using string grouping (no float maths). */
export function formatMoney(decimal: string | null | undefined): string {
  if (decimal === null || decimal === undefined || decimal === "") return "—";
  const neg = decimal.startsWith("-");
  const [int, frac = "00"] = decimal.replace("-", "").split(".");
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}₹${rest ? rest + "," : ""}${last3}.${frac.padEnd(2, "0").slice(0, 2)}`;
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

export const ACTION_LABEL: Record<string, string> = {
  CREATE: "Created",
  SUBMIT: "Submitted",
  RESUBMIT: "Resubmitted",
  APPROVE: "Approved",
  REJECT: "Rejected",
};
