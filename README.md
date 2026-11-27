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
| PO-2026-005 | creator1 | Submitted | `sample_4`: garbled text layer, so the details were typed in by hand |
| PO-2026-007 | creator2 | Rejected | Self-made PDF, rejected with a reason; the creator can fix it and resubmit |
| PO-2026-008 | lead1 | Submitted | lead1 can't approve this PO; approver1 can |
| PO-2026-009 | creator1 | Draft | Self-made PDF; all checks pass and it is ready to submit |

To see the duplicate check, upload `docs/sample_3_resent.pdf` as any creator. It is refused because PO-2026-001 already exists.

## What works

- **Core A:** login (bcrypt), roles, the full status flow with resubmit, all 7 server rules, atomic approve, and append-only history.
- **Core B:** Vercel → Render → Supabase Postgres, PDFs in a private Supabase Storage bucket, `/health`, structured logs, and secrets in env vars.
- **Part 1, L1 and L2 both work.** Header fields, total and line items are read from digital PDFs. All 5 checks run on the server, and failed fields are highlighted in an editable form.
- **Results on the provided samples:** sample 1 is read fully, including a wrapped description. Sample 2's mismatch is flagged and submit is blocked. Sample 3 is refused as a duplicate. Sample 4 is detected as garbled and switches to manual entry.
- **Self-made PDFs** (in `docs/extra-pos/`) use labels and formats not in the samples: `Order No.`, `Supplier`, `Item Code`/`Rate` columns, `Rs.`, `18/11/2026`, `Total Amount`. All are read correctly.
- **OCR is not done.** See the section below for how I would add it.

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

In both cases the user sees a clear message and an **empty form to fill in by hand** (`extraction_method = manual`). The form is never filled with garbage. All values, parsed or typed, go through the same parsers and checks.

**How I would add OCR:**
1. Render each page to an image (pdf.js or `pdftoppm`).
2. Straighten and clean it up (deskew, binarise).
3. Run Tesseract (`tesseract.js`, `eng`), which gives words with bounding boxes.
4. Build the same positioned-lines structure the text-layer reader produces, so the **existing parser runs unchanged**. Its unit tests already cover sample 4's boxed-grid template.
5. Save `extraction_method = ocr` and highlight low-confidence words.

Typical OCR mistakes are 0/O, 1/l/I, 5/S, 8/B, a dropped decimal point, `,` vs `.`, and ₹ read as `2`. The line maths and PO maths checks catch most misread numbers. A misread SKU or vendor name is *not* caught, so OCR'd POs always need human review. Sending supplier documents to a cloud OCR or LLM is a data-sharing decision for PEP Brands; local Tesseract avoids that question.

**Messy input handled:**
- PO number labels: `PO Number`, `P.O. #`, `Order No.`, `Purchase Order No.`
- Dates: `15-11-2026`, `15/11/2026`, `15.11.2026`, `15 Nov 2026`
- Money: `₹1,24,500.00`, `Rs. 124500`, `INR 1,24,500`, `124,500`, `124500/-`
- Quantities with commas, wrapped descriptions, an extra `Sr.` column, and values placed below their label in boxed headers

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
| Opening, editing or submitting **another creator's PO** | **404** | `loadVisible` [po.service.ts:104](apps/api/src/po/po.service.ts#L104). The visibility rule is in the SQL `WHERE`: the creator, or an Approver once the PO has left DRAFT. |
| Approving or rejecting **your own** PO (even `lead1`) | **403** | `created_by <> me` inside the update [po.service.ts:296](apps/api/src/po/po.service.ts#L296); the error is chosen at [:303](apps/api/src/po/po.service.ts#L303) |
| Approver editing a PO | **403** | `@Roles('CREATOR')` on `PUT`, plus the owner check [po.service.ts:118](apps/api/src/po/po.service.ts#L118) |
| Editing a SUBMITTED/APPROVED PO, second approve, approving a non-SUBMITTED PO | **409** | [po.service.ts:121](apps/api/src/po/po.service.ts#L121), [:305](apps/api/src/po/po.service.ts#L305) |
| Reject without a reason | **400** | DTO validation, then a trim check [po.service.ts:287](apps/api/src/po/po.service.ts#L287) |
| Submit while checks fail | **422** with field paths | [po.service.ts:258](apps/api/src/po/po.service.ts#L258) |
| Duplicate PO number | **409**, without saying whose PO it is | `UNIQUE` in [001_init.sql](apps/api/db/migrations/001_init.sql#L22), mapped at [po.service.ts:490](apps/api/src/po/po.service.ts#L490) |

**Why 404 for other creators' POs:** a 403 would confirm that the ID exists. With 404, guessing IDs tells an attacker nothing. Approving your own PO is a **403** because there you can legitimately see the PO; it is the action that is forbidden.

**History is append-only in the database itself.** A trigger rejects `UPDATE`/`DELETE` on `po_actions` ([001_init.sql:67](apps/api/db/migrations/001_init.sql#L67)), and the API has no edit or delete routes. **Row-level security is on with no policies**, so Supabase's auto-generated REST API cannot touch the tables; only this backend can.

**All rules are tested over plain HTTP** (like curl): `npm run test:rules` makes 60 checks covering every rule above, including two approvals at the same moment.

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
| `npx jest` | 61 unit tests: money, date and quantity parsing, the checks, the PDF parser, readability |
| `npm run test:rules` | 60 end-to-end checks over HTTP (`BASE_URL` sets the target) |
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
  - Frontend: Next.js 15, Tailwind CSS 4, `lucide-react`, `next-themes`, Inter.
  - Starter templates: `create-next-app` and `nest new`; nothing else.
- **AI use:** built with Claude Code in a single session. The unedited transcript is in [`/ai-session/`](ai-session/).

## Known limitations and next steps

- **No OCR.** Scans need manual entry. OCR is the next step, as described above.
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
