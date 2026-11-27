// Thin fetch wrapper for the NestJS API (proxied at /api by next.config.ts).
// The session cookie is first-party and httpOnly, so the browser sends it
// automatically and JS never touches it.

export type Role = "CREATOR" | "APPROVER";
export type PoStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

export interface User {
  id: string;
  username: string;
  displayName: string;
  roles: Role[];
}

export interface Issue {
  field: string;
  code: string;
  message: string;
}

export interface LineItem {
  sku: string | null;
  description: string | null;
  quantity: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
}

export interface PoSummary {
  id: string;
  poNumber: string | null;
  poDate: string | null;
  vendorName: string | null;
  documentTotal: string | null;
  status: PoStatus;
  createdBy: string;
  isMine: boolean;
  lineCount: number;
  submittedAt: string | null;
  updatedAt: string;
}

export interface HistoryEntry {
  id: number;
  action: "CREATE" | "SUBMIT" | "RESUBMIT" | "APPROVE" | "REJECT";
  fromStatus: PoStatus | null;
  toStatus: PoStatus;
  remark: string | null;
  at: string;
  by: string;
  byName: string;
}

export interface PoDetail {
  id: string;
  poNumber: string | null;
  poDate: string | null;
  vendorName: string | null;
  documentTotal: string | null;
  status: PoStatus;
  createdBy: string;
  createdByName: string;
  isMine: boolean;
  extractionMethod: "text_layer" | "ocr" | "manual";
  extractionNote: string | null;
  fileName: string | null;
  hasFile: boolean;
  rejectionReason: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lineItems: LineItem[];
  checks: {
    ok: boolean;
    issues: Issue[];
    warnings: string[];
    calculatedTotal: string | null;
    totalsMatch: boolean | null;
    lineItemsChecked: boolean;
  };
  history: HistoryEntry[];
  permissions: { canEdit: boolean; canSubmit: boolean; canDecide: boolean };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues: Issue[] = [],
    public requestId?: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const raw = data?.message;
    let message = Array.isArray(raw) ? raw.join(", ") : raw || friendly(res.status);
    // Server errors carry a reference that matches the API log line, so support can find it.
    if (res.status >= 500 && data?.requestId) message += ` (Reference: ${data.requestId.slice(0, 8)})`;
    throw new ApiError(res.status, message, data?.issues ?? [], data?.requestId);
  }
  return data as T;
}

function friendly(status: number) {
  if (status === 401) return "Please log in.";
  if (status === 403) return "You don't have permission to do that.";
  if (status === 404) return "Not found.";
  if (status >= 500) return "Something went wrong on our side. Please try again.";
  return "Request failed.";
}

/** Two-step upload: signed URL from our API, then PUT straight to storage, then create the PO. */
export async function uploadPo(file: File): Promise<PoDetail> {
  const { signedUrl, path } = await api<{ signedUrl: string; path: string }>("/api/pos/upload-url", {
    method: "POST",
    body: { fileName: file.name },
  });
  let put: Response;
  try {
    put = await fetch(signedUrl, { method: "PUT", headers: { "content-type": "application/pdf" }, body: file });
  } catch {
    throw new ApiError(0, "Upload failed — check your connection and try again.");
  }
  if (!put.ok) throw new ApiError(put.status, "Upload to storage failed. Please try again.");
  return api<PoDetail>("/api/pos", { method: "POST", body: { filePath: path, fileName: file.name } });
}
