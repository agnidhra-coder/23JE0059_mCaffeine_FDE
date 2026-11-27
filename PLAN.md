# Build plan — PO Desk (PEP Brands FDE assignment)

Deadline **Sat 28-11-2026 22:00 IST**. Started Fri 27-11 ~19:00 → ~27 h incl. sleep.
Priority order follows the marks: Core A (25) + Core B (20) must be live and solid before Part 1 (15).

## Architecture

```
Browser ──▶ Next.js on Vercel (UI only)
              │  rewrites /api/* and /health  (same origin → first-party cookie, no CORS)
              ▼
            NestJS on Render (free, Singapore; kept awake by cron-job.org + UptimeRobot on /health)
              ├─▶ Supabase Postgres (session pooler)  users, purchase_orders, po_line_items, po_actions
              └─▶ Supabase Storage (private bucket)   original PDFs, signed links only
```

| Decision | Why |
|---|---|
| Separate NestJS API | Guards/decorators make every authorization rule explicit and greppable |
| Plain SQL via `pg` (no ORM) | Atomic `UPDATE … WHERE status='SUBMITTED' AND created_by <> $me` is visible and explainable |
| Money = BIGINT paise, dates = DATE | Brief requirement; no float rounding |
| Own login: bcryptjs (cost 10) + JWT in httpOnly cookie | Few moving parts; cost 10 because Render free = 0.1 CPU |
| Other creators' POs → **404** | Doesn't reveal that a PO id exists |
| Duplicate guard = DB `UNIQUE(po_number)` | Holds even under concurrent uploads; API maps error 23505 → 409 "already exists" |
| `po_actions` append-only via DB trigger | Not just "no route" — even a bug or SQL client can't rewrite history |
| RLS on, no policies | Supabase's auto REST API can't touch our tables; only our backend can |
| Upload browser → Storage via signed URL, then API parses | Avoids proxy body-size limits; file never touches server disk |

## Permission matrix (enforced in the API, not the UI)

| Action | Rule | Failure |
|---|---|---|
| any `/api/*` except login | valid session cookie | 401 |
| list / open PO | creator of it, or an Approver (approvers see non-DRAFT) | 404 |
| create / edit / submit | `CREATOR` role + owner + status DRAFT/REJECTED | 403 / 404 / 409 |
| approve / reject | `APPROVER` role + not the creator + status SUBMITTED | 403 / 403 / 409 |
| reject | non-empty reason | 400 |
| submit | all server-side checks pass (re-run, ignores client) | 422 with per-field errors |

## Phases

| # | When (target) | Work | Done when |
|---|---|---|---|
| 0 | Fri 19:00–21:00 | Scaffold ✅, GitHub repo, Supabase project, migrate + seed, deploy API (Render) + web (Vercel), pingers | Public URL shows `/health` 200 from Supabase |
| 1 | Fri 21:00–23:00 | Auth: login/logout/me, JWT cookie, `AuthGuard`, `RolesGuard` | curl: 401 without cookie, 200 with |
| 2 | Fri 23:00–02:00 | POs: create/edit/list/get, submit/resubmit/approve/reject, action history, atomic transitions | Scripted curl/e2e test of every rule in the matrix passes |
| 3 | Sat 09:00–10:30 | Storage: signed upload, PDF validation (magic bytes, ≤5 MB), signed view link | Original PDF opens from PO page |
| 4 | Sat 10:30–14:00 | Part 1: text extraction, garbled detection, header (L1) + line items (L2) parser, money/date parsing, 5 checks; unit tests on all 4 samples | Samples 1–4 produce expected output |
| 5 | Sat 14:00–18:00 | UI: login, PO list, upload → review form (highlighted fields, editable lines), PO page (history, PDF, approve/reject) | Usable without instructions |
| 6 | Sat 18:00–21:00 | README, architecture + request journey, deploy check from a clean browser, export AI transcript to `/ai-session/` | All 4 deliverables ready |
| 7 | only if ahead | Optional OCR for sample 4 (client-side tesseract.js → same parser + checks) | — |

Buffer: 21:00–22:00. Commit at every working step.

## Part 1 approach (summary)
1. `unpdf`/pdf.js text items with x/y positions → rebuild lines.
2. **Readability check**: share of "normal" chars (letters, digits, common punctuation, ₹) and presence of anchor words (PO / Date / Total / Qty). Sample 4 fails → `extraction_method = manual`, empty form + clear message.
3. Header via label regexes (`PO Number|P.O. #|Order No.|Purchase Order No.`), dates `dd-mm-yyyy | dd/mm/yyyy | dd.mm.yyyy | dd Mon yyyy`.
4. Line items: rows starting with an SKU pattern; continuation lines (no SKU, no numbers) appended to the previous description.
5. Money parser: strip `₹ / Rs. / INR / commas` → paise via string math (no floats).
6. Checks run in one pure module, used by both the extract and submit endpoints.
