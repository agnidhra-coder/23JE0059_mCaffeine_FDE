# PO Desk: purchase orders for PEP Brands

**23JE0059 · Agnidhra Sinha**. PEP Brands FDE technical assignment.

A small internal web app that replaces the inbox-and-spreadsheet PO process. Creators upload a PO PDF, and the tool reads it. The server checks the numbers and blocks duplicates. A Finance approver then approves the PO, or rejects it with a reason. Every rule is enforced by the API, and every action is recorded.

## Live app and test logins

**https://pep-po.vercel.app** (health check: https://pep-po.vercel.app/health)

| Username | Role | Password |
|---|---|---|
| `creator1` | Creator | `PASSWORD_HERE` |
| `creator2` | Creator | same |
| `approver1` | Approver | same |
| `lead1` | Creator + Approver | same |

**Demo data** was loaded with `apps/api/scripts/seed-demo.mjs`. The script goes through the real API: upload, PDF reading, checks, then submit/approve/reject.

| PO | Owner | Status | What it shows |
|---|---|---|---|
| PO-2026-001 | creator1 | Approved | `sample_1`, read from the PDF, with its full history |
| PO-2026-003 | creator2 | Draft | `sample_2`: the total mismatch is flagged, so it can't be submitted |
| *(no number yet)* | creator1 | Draft | `sample_4`: its text layer is garbled, so nothing was filled in. **Open it and press "Run OCR"**; it fills in as PO-2026-005 in a few seconds. |
| PO-2026-007 | creator2 | Rejected | Self-made PDF, rejected with a reason; the creator can fix it and resubmit |
| PO-2026-008 | lead1 | Submitted | lead1 can't approve this PO; approver1 can |
| PO-2026-009 | creator1 | Submitted | Self-made PDF, waiting for approval |

To see the duplicate check, upload `docs/sample_3_resent.pdf` as any creator. It is refused because PO-2026-001 already exists.

## What works

- **Core A:** login (bcrypt), roles, the full status flow with resubmit, all 7 server rules, atomic approve, and append-only history.
- **Core B:** Vercel → Render → Supabase Postgres, PDFs in a private Supabase Storage bucket, `/health`, structured logs, and secrets in env vars.
- **Part 1, L1 and L2 both work.** Header fields, total and line items are read from digital PDFs. All 5 checks run on the server, and failed fields are highlighted in an editable form.
- **Results on the provided samples:** sample 1 is read fully, including a wrapped description. Sample 2's mismatch is flagged and submit is blocked. Sample 3 is refused as a duplicate. Sample 4 is detected as garbled, and then **read correctly with OCR**: all header fields and 4 line items, with the totals matching and every check passing.
- **Self-made PDFs** (in `docs/extra-pos/`) use labels and formats not in the samples: `Order No.`, `Supplier`, `Item Code`/`Rate` columns, `Rs.`, `18/11/2026`, `Total Amount`. All are read correctly.
- **Optional OCR challenge: done.** It runs in the browser and is described below.

## Architecture and request journey

```mermaid
flowchart LR
  B[Browser] -- "/ and /api/*  (one origin, httpOnly cookie)" --> V[Next.js on Vercel<br/>UI only]
  V -- "rewrite /api/* and /health" --> R[NestJS API on Render<br/>auth · rules · PDF reading]
  R -- "SQL (pg, session pooler)" --> DB[(Supabase Postgres)]
  R -- "signed URLs" --> S[(Supabase Storage<br/>private bucket)]
  B -. "PUT PDF with one-time signed URL" .-> S
  P[cron-job.org + UptimeRobot] -- "GET /health" --> R
```

**When a creator clicks "Upload PO PDF":**
1. **Browser:** checks the file is a PDF of at most 5 MB, then calls `POST /api/pos/upload-url`. Vercel forwards the call to Render.
2. **API:** the auth guard checks the session cookie (401 if missing) and the roles guard requires `CREATOR` (403 otherwise). The API asks Storage for a **one-time signed upload URL** in the user's own folder, `uploads/<userId>/<uuid>.pdf`.
3. **Browser to Storage:** the PDF is `PUT` straight into the private bucket. It never sits on the server's disk, and it never goes through Vercel's request-size limit.
4. **Browser:** calls `POST /api/pos {filePath}`.
5. **API:**
   - Refuses paths outside the caller's folder, then downloads the file and checks `%PDF-` and the 5 MB limit.
   - Reads the text layer, decides whether it is readable, and parses the header and line items.
   - Turns money into **integer paise** and dates into **ISO**.
6. **Database:** in one transaction, the API inserts the PO as `DRAFT`, its line items, and a `CREATE` history entry. If `UNIQUE(po_number)` fails, it returns **409 "PO number … already exists"** and deletes the uploaded file.
7. **Response:** the PO comes back with its check results and field paths (for example `lineItems.2.lineTotal`). The browser opens the review form with failed fields highlighted.

On **submit**, the server locks the row (`SELECT … FOR UPDATE`), re-runs the checks on the **stored** data whatever the browser sent, then changes the status and writes history in the same transaction. **Approve/reject** is a single conditional `UPDATE … WHERE status='SUBMITTED' AND created_by <> me`. Two clicks at the same moment cannot both succeed; this is tested.

## Readable vs unreadable PDFs

Counting text is not enough: `sample_4` has plenty of text, but it is all junk characters. The check lives in [`readability.ts`](apps/api/src/extraction/readability.ts):
1. Fewer than 30 non-space characters → **no text layer** (a scan).
2. Less than **85 %** "normal" characters (letters, digits, common punctuation, ₹), or fewer than two PO words (PO, total, qty, vendor…) → **garbled**. Sample 4 scores 11 %.

In both cases the user sees a clear message and an **empty form** (`extraction_method = manual`). The form is never filled with garbage. The user can type the details, or press **Run OCR**.

### OCR (the optional challenge)

The server only has 0.1 CPU (Render's free tier), so OCR runs **in the browser**. That takes about 4–5 seconds for sample 4 on a laptop.
1. [`ocr.ts`](apps/web/src/lib/ocr.ts) draws each page with **pdf.js** at about 216 dpi and reads it with **tesseract.js** in a Web Worker. The PDF never goes to a third-party service; the browser only downloads the OCR engine.
2. **Two passes**, because each catches what the other misses:
   - The page as drawn, with Tesseract's automatic layout, catches boxed totals and header fields.
   - A **black-and-white** copy in *sparse-text* mode catches shaded table headers and cell values. Tesseract skips text on a grey background.

   The results are merged by word position, so nothing is counted twice.
3. The browser sends only the **words and their positions** to `POST /api/pos/:id/ocr`. The server checks the same rules as editing (owner only, DRAFT or REJECTED only, and only for PDFs whose text layer was unreadable).
4. [`ocr-lines.ts`](apps/api/src/extraction/ocr-lines.ts) joins words into the same positioned lines the text-layer reader produces. It also fixes typical OCR slips **inside numbers only**, such as `6OO` → `600` and `l,200` → `1,200`. Words like `HY-305` are never changed. Then the **same parser and the same checks** run, and the PO is saved as `extraction_method = ocr` with its average confidence and count of unclear words.

**Where OCR fails, and what catches it:**
- Misread digits, a dropped decimal point, or `,` vs `.` → caught by the line maths and PO maths checks (qty × price, and the sum of lines vs the total).
- A misread SKU, description or vendor name → **not caught**. That's why the form says to compare every value with the PDF.
- A tilted or blurred phone photo → lower confidence and missing fields, which show as "required" so the user fills them in.

OCR text is treated like typed input: the server re-runs every check on submit.

Using cloud OCR or an LLM instead would mean sending supplier documents to a third party. That's a decision for PEP Brands; browser Tesseract avoids it.

**Messy input handled:**
- PO number labels: `PO Number`, `P.O. #`, `Order No.`, `Purchase Order No.`
- Dates: `15-11-2026`, `15/11/2026`, `15.11.2026`, `15 Nov 2026`
- Money: `₹1,24,500.00`, `Rs. 124500`, `INR 1,24,500`, `124,500`, `124500/-`
- Quantities with commas, wrapped descriptions, an extra `Sr.` column, and values placed below their label in boxed headers (sample 4's template, via OCR)

**Not handled yet:**
- Tables with no header row
- Totals written only in words
- Multi-currency POs
- Non-English text, which the readability check treats as garbled

## Access control: 401 / 403 / 404 / 409, and where each lives

| Situation | Response | Where |
|---|---|---|
| No or invalid session | **401** | Global `AuthGuard` [auth.guard.ts:24](apps/api/src/auth/auth.guard.ts#L24), registered as `APP_GUARD` [auth.module.ts:26](apps/api/src/auth/auth.module.ts#L26). Every route is protected by default; only login, logout and `/health` are `@Public()`. |
| Wrong role (e.g. a Creator calls approve) | **403** | `RolesGuard` [roles.guard.ts:24](apps/api/src/auth/roles.guard.ts#L24), driven by `@Roles(...)` on each route in [po.controller.ts](apps/api/src/po/po.controller.ts) |
| Opening, editing, submitting, OCR-ing or deleting **another creator's PO** | **404** | `loadVisible` [po.service.ts:105](apps/api/src/po/po.service.ts#L105). The visibility rule is in the SQL `WHERE`: the creator, or an Approver once the PO has left DRAFT. |
| Approving or rejecting **your own** PO (even `lead1`) | **403** | `created_by <> me` inside the update [po.service.ts:325](apps/api/src/po/po.service.ts#L325); the error is chosen at [:332](apps/api/src/po/po.service.ts#L332) |
| Approver editing a PO or running OCR | **403** | `@Roles('CREATOR')` on `PUT` and `/ocr`, plus the owner check [po.service.ts:119](apps/api/src/po/po.service.ts#L119) |
| Editing a SUBMITTED/APPROVED PO, second approve, approving a non-SUBMITTED PO, OCR on a PO whose text layer was readable | **409** | [po.service.ts:122](apps/api/src/po/po.service.ts#L122), [:334](apps/api/src/po/po.service.ts#L334), [:206](apps/api/src/po/po.service.ts#L206) |
| Deleting a PO that was submitted, approved or rejected | **409** | Only a never-submitted DRAFT can be discarded, by its creator. API check in `deleteDraft` ([po.service.ts](apps/api/src/po/po.service.ts)), and a DB trigger refuses it too ([002_discard_drafts.sql](apps/api/db/migrations/002_discard_drafts.sql)). |
| Reject without a reason | **400** | DTO validation, then a trim check [po.service.ts:316](apps/api/src/po/po.service.ts#L316) |
| Submit while checks fail | **422** with field paths | [po.service.ts:287](apps/api/src/po/po.service.ts#L287) |
| Duplicate PO number (upload, edit or OCR) | **409**, without saying whose PO it is | `UNIQUE` in [001_init.sql](apps/api/db/migrations/001_init.sql#L22), mapped at [po.service.ts:537](apps/api/src/po/po.service.ts#L537) |

**Why 404 for other creators' POs:** a 403 would confirm that the ID exists. With 404, guessing IDs tells an attacker nothing. Approving your own PO is a **403** because there you can legitimately see the PO; it is the action that is forbidden.

**History is append-only in the database itself.** A trigger rejects `UPDATE`/`DELETE` on `po_actions` ([001_init.sql:67](apps/api/db/migrations/001_init.sql#L67)), and the API has no routes to edit history. The one exception is a creator discarding their own **never-submitted draft**, such as a wrong upload. Its history holds only the upload entry, and it is removed together with the draft ([002_discard_drafts.sql](apps/api/db/migrations/002_discard_drafts.sql)). Once a PO has been submitted, neither it nor its history can be deleted. **Row-level security is on with no policies**, so Supabase's auto-generated REST API cannot touch the tables; only this backend can.

**All rules are tested over plain HTTP** (like curl): `npm run test:rules` makes 74 checks covering every rule above, including two approvals at the same moment and the OCR endpoint.

## Running locally

Requirements: Node 22+ and a Supabase project (Postgres plus a private bucket named `po-pdfs`).

```bash
# API: http://localhost:4000
cd apps/api && cp .env.example .env   # fill it in; names and help text are in the file
npm install
npm run db:migrate && npm run db:seed # tables + the 4 test users (password = SEED_USER_PASSWORD)
npm run start:dev

# Web: http://localhost:3000 (sends /api to localhost:4000 unless API_URL is set)
cd apps/web && npm install && npm run dev
```

**Tests and tools** (run in `apps/api`):

| Command | What it does |
|---|---|
| `npx jest` | 72 unit tests: money, date and quantity parsing, the checks, the PDF parser, readability, turning OCR words into lines and fixing OCR digit slips |
| `npm run test:rules` | 74 end-to-end checks over HTTP (`BASE_URL` sets the target) |
| `npm run build && node scripts/extract-samples.mjs` | Runs the PDF reader on every sample |
| `npm run db:reset-pos -- --yes && npm run seed:demo` | Reloads the demo data |

**Deployment:**
- Render runs `render.yaml`: root `apps/api`, Singapore region, `healthCheckPath: /health`.
- Vercel uses root `apps/web` and needs `API_URL`.
- Supabase is in the Mumbai region.
- The Render free tier sleeps after 15 minutes idle. cron-job.org (every 10 minutes) and UptimeRobot (every 5 minutes) call `/health` to keep it awake. The same calls keep Supabase active; a free Supabase project pauses after about a week idle and is restored from its dashboard with **Restore project**.

## Diagnosing a failure ("Approve is failing on Monday")

1. **`/health`**: 200 with a DB latency means the app and database are fine. 503 `db: unreachable` means a database or config problem: check whether Supabase is paused and whether `DATABASE_URL` is right.
2. **Render logs**: every request is one JSON line with time, method, path, status, duration, user and request ID. Filter for `/approve`:
   - **403** means the approver created the PO.
   - **409** means the PO isn't SUBMITTED.
   - **401** means the session expired.
   - **500** has the full error and stack under the same request ID. The user sees the first 8 characters of that ID in the error message, so you can search the logs for it.
3. **Config**: a missing env var stops the app at boot with a message naming the variable. Check the Render env vars and the last deploy.

## Key decisions and libraries

- **Separate NestJS backend.** Guards and decorators make every rule explicit, and the UI is only a client of the API.
- **Plain SQL (`pg`), no ORM**, so the atomic conditional updates are visible in the code.
- **Own login:** `bcryptjs` at cost 10 (Render's free tier has 0.1 CPU), and a JWT in an `httpOnly`, `SameSite=Lax` cookie. Roles are re-read from the database on every request.
- **Same-origin through Vercel rewrites**, so cookies are first-party and no CORS is needed.
- **Money as `BIGINT` paise and quantities as `NUMERIC`.** Products are computed with BigInt; floats are never used.
- **PDF reading:** `unpdf` (pdf.js) text items with x/y positions. Table columns come from the header row's positions.
- **Libraries:**
  - Backend: NestJS 11, `@nestjs/jwt`, `class-validator`, `@supabase/supabase-js`, Jest.
  - Frontend: Next.js 15, Tailwind CSS 4, `lucide-react`, `next-themes`, Inter, plus `pdfjs-dist` and `tesseract.js` for OCR.
  - Starter templates: `create-next-app` and `nest new`; nothing else.
- **AI use:** built with Claude Code in a single session. The unedited transcript is in [`/ai-session/`](ai-session/).

## Known limitations and next steps

- **OCR runs in the browser**, so it depends on the user's device and reads at most 3 pages. It has no deskew step yet, so tilted phone photos read poorly. A server-side OCR worker on a bigger machine would remove both limits.
- **The parser is rule-based.** An unusual layout, such as a vendor name only in a logo or a table with no headers, leaves fields empty for the user to fill. Fields are never guessed.
- **Security hardening still to do:**
  - No login rate limiting.
  - Sessions can't be revoked before their 8-hour expiry.
  - The TLS connection to Supabase is encrypted, but its certificate isn't verified.
  - The app connects as the database owner, which could `TRUNCATE` history; production should use a least-privilege role.
- **Uploads that never become a PO stay in storage.** A daily cleanup job would fix that.
- **Approvers can also see APPROVED/REJECTED POs**, for audit. No pagination or search yet (500-row cap).
- **Next:**
  - Email or Slack notification when a PO is waiting
  - Vendor and SKU master data, to flag rates that differ from agreed prices (the PO-2026-007 case)
  - CSV export for Finance
