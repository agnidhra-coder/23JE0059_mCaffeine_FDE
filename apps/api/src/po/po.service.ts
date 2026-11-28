import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient, QueryResult, QueryResultRow } from 'pg';

/** Either the pool (DbService) or a client inside a transaction. */
interface Queryable {
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}
import type { AuthUser } from '../auth/auth.types';
import { DbService } from '../db/db.service';
import { ExtractionService } from '../extraction/extraction.service';
import { EMPTY_MANUAL, type ExtractedPo } from '../extraction/extraction.types';
import type { OcrPage } from '../extraction/ocr-lines';
import { StorageService } from '../storage/storage.service';
import { runChecks, type CheckIssue, type PoForCheck } from './checks';
import type { UpdatePoDto } from './po.dto';
import {
  milliToDecimal,
  normalisePoNumber,
  numericToMilli,
  paiseToDecimal,
  parseDateToIso,
  parseMoneyToPaise,
  parseQuantityToMilli,
} from './parsing';

export type PoStatus = 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
const EDITABLE: PoStatus[] = ['DRAFT', 'REJECTED'];
export const MAX_PDF_BYTES = 5 * 1024 * 1024;

interface PoRow {
  id: string;
  po_number: string | null;
  po_date: string | null;
  vendor_name: string | null;
  document_total_paise: number | null;
  status: PoStatus;
  created_by: string;
  extraction_method: string;
  extraction_note: string | null;
  file_path: string | null;
  file_name: string | null;
  rejection_reason: string | null;
  decided_at: Date | null;
  submitted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface LineRow {
  line_no: number;
  sku: string | null;
  description: string | null;
  quantity: string | null;
  unit_price_paise: number | null;
  line_total_paise: number | null;
}

/** A PO line as stored: parsed integers, ready for the checks. */
interface ParsedLine {
  sku: string | null;
  description: string | null;
  quantityMilli: number | null;
  unitPricePaise: number | null;
  lineTotalPaise: number | null;
}

const isApprover = (u: AuthUser) => u.roles.includes('APPROVER');
const isCreator = (u: AuthUser) => u.roles.includes('CREATOR');
const clean = (s: string | null | undefined) => {
  const t = s?.replace(/\s+/g, ' ').trim();
  return t ? t : null;
};

/**
 * All PO business rules. Role checks (@Roles) happen in the controller; the
 * per-record rules that need the PO row — ownership, "not your own PO",
 * status transitions — live here, next to the SQL that enforces them.
 */
@Injectable()
export class PoService {
  private readonly logger = new Logger(PoService.name);

  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly extraction: ExtractionService,
  ) {}

  // ───────────────────────── visibility ─────────────────────────

  /**
   * RULE 4 / 7 — who may see a PO: its creator, or an Approver once it has left
   * DRAFT. Anyone else gets 404 (not 403), so probing ids reveals nothing about
   * whether a PO exists.
   */
  private async loadVisible(client: Queryable, user: AuthUser, id: string, forUpdate = false) {
    const { rows } = await client.query<PoRow>(
      `SELECT * FROM purchase_orders
        WHERE id = $1 AND (created_by = $2 OR ($3 AND status <> 'DRAFT'))
        ${forUpdate ? 'FOR UPDATE' : ''}`,
      [id, user.id, isApprover(user)],
    );
    if (!rows[0]) throw new NotFoundException('PO not found.');
    return rows[0];
  }

  /** RULE 4 — only the creator may change a PO, and only while DRAFT or REJECTED. */
  private assertCreatorCanChange(user: AuthUser, po: PoRow) {
    if (po.created_by !== user.id) {
      throw new ForbiddenException('Only the person who created this PO can change it.');
    }
    if (!EDITABLE.includes(po.status)) {
      throw new ConflictException(`This PO is ${po.status} and can no longer be edited.`);
    }
  }

  // ───────────────────────── upload + create ─────────────────────────

  async createUploadUrl(user: AuthUser) {
    // Each upload gets a fresh path inside the user's own folder; createFromUpload
    // refuses paths outside it, so nobody can claim someone else's file.
    const path = `uploads/${user.id}/${randomUUID()}.pdf`;
    return this.storage.createSignedUpload(path);
  }

  async createFromUpload(user: AuthUser, filePath: string, fileName: string) {
    if (!filePath.startsWith(`uploads/${user.id}/`)) {
      throw new ForbiddenException('That upload does not belong to you.');
    }
    const pdf = await this.storage.download(filePath);
    if (!pdf) throw new BadRequestException('Upload not found. Please upload the file again.');
    if (pdf.length > MAX_PDF_BYTES) {
      await this.storage.remove(filePath);
      throw new BadRequestException('The PDF is larger than 5 MB.');
    }
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') {
      await this.storage.remove(filePath);
      throw new BadRequestException('That file is not a PDF.');
    }

    let extracted: ExtractedPo;
    try {
      extracted = await this.extraction.extract(pdf);
    } catch (err) {
      this.logger.error(`Extraction crashed for ${filePath}: ${(err as Error).message}`, (err as Error).stack);
      extracted = EMPTY_MANUAL('This PDF could not be read automatically. Please enter the details by hand.');
    }

    const { header, lines } = parseExtracted(extracted);

    try {
      const id = await this.db.tx(async (c) => {
        const { rows } = await c.query<{ id: string }>(
          `INSERT INTO purchase_orders
             (po_number, po_date, vendor_name, document_total_paise, created_by,
              extraction_method, extraction_note, file_path, file_name)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [header.poNumber, header.poDate, header.vendorName, header.documentTotalPaise, user.id,
            extracted.method, extracted.note, filePath, clean(fileName) ?? 'document.pdf'],
        );
        await this.insertLines(c, rows[0].id, lines);
        await this.logAction(c, rows[0].id, user.id, 'CREATE', null, 'DRAFT', `Uploaded ${fileName} (${extracted.method})`);
        return rows[0].id;
      });
      return this.getDetail(user, id);
    } catch (err) {
      if (isDuplicatePoNumber(err)) {
        // The file of a rejected duplicate is not kept.
        await this.storage.remove(filePath);
        throw duplicateError(header.poNumber);
      }
      throw err;
    }
  }

  // ───────────────────────── OCR ─────────────────────────

  /**
   * Fills a DRAFT/REJECTED PO from OCR words recognised in the browser.
   * Same owner/status rules as editing; only allowed when the server itself
   * found the PDF's text layer unusable (extraction_method = 'manual').
   * The words go through the same parser, and the checks re-run on submit as
   * always — OCR output is treated like typed input, never trusted.
   */
  async applyOcr(user: AuthUser, id: string, pages: OcrPage[]) {
    const extracted = this.extraction.fromOcr(pages);
    if (extracted.method !== 'ocr') {
      throw new UnprocessableEntityException(extracted.note ?? "OCR couldn't read this PO.");
    }
    const { header, lines } = parseExtracted(extracted);

    try {
      await this.db.tx(async (c) => {
        const po = await this.loadVisible(c, user, id, true);
        this.assertCreatorCanChange(user, po);
        if (po.extraction_method === 'text_layer') {
          throw new ConflictException('This PO was already read from its text layer; OCR is only for unreadable PDFs.');
        }
        await c.query(
          `UPDATE purchase_orders
              SET po_number = $2, po_date = $3, vendor_name = $4, document_total_paise = $5,
                  extraction_method = 'ocr', extraction_note = $6, updated_at = now()
            WHERE id = $1`,
          [id, header.poNumber, header.poDate, header.vendorName, header.documentTotalPaise, extracted.note],
        );
        await c.query('DELETE FROM po_line_items WHERE po_id = $1', [id]);
        await this.insertLines(c, id, lines);
      });
    } catch (err) {
      if (isDuplicatePoNumber(err)) throw duplicateError(header.poNumber);
      throw err;
    }
    return this.getDetail(user, id);
  }

  // ───────────────────────── edit ─────────────────────────

  async update(user: AuthUser, id: string, dto: UpdatePoDto) {
    // Parse first: anything that isn't a valid number/date is sent back as a
    // field error instead of being silently stored as empty.
    const issues: CheckIssue[] = [];
    const header = {
      poNumber: normalisePoNumber(dto.poNumber),
      poDate: blank(dto.poDate) ? null : parseDateToIso(dto.poDate),
      vendorName: clean(dto.vendorName),
      documentTotalPaise: blank(dto.documentTotal) ? null : parseMoneyToPaise(dto.documentTotal),
    };
    if (!blank(dto.poDate) && !header.poDate) issues.push(bad('poDate', 'Invalid date. Use DD-MM-YYYY.'));
    if (!blank(dto.documentTotal) && header.documentTotalPaise === null) issues.push(bad('documentTotal', 'Invalid amount.'));

    const lines: ParsedLine[] = dto.lineItems.map((li, i) => {
      const parsed = {
        sku: clean(li.sku),
        description: clean(li.description),
        quantityMilli: blank(li.quantity) ? null : parseQuantityToMilli(li.quantity),
        unitPricePaise: blank(li.unitPrice) ? null : parseMoneyToPaise(li.unitPrice),
        lineTotalPaise: blank(li.lineTotal) ? null : parseMoneyToPaise(li.lineTotal),
      };
      if (!blank(li.quantity) && parsed.quantityMilli === null) issues.push(bad(`lineItems.${i}.quantity`, `Line ${i + 1}: invalid quantity.`));
      if (!blank(li.unitPrice) && parsed.unitPricePaise === null) issues.push(bad(`lineItems.${i}.unitPrice`, `Line ${i + 1}: invalid unit price.`));
      if (!blank(li.lineTotal) && parsed.lineTotalPaise === null) issues.push(bad(`lineItems.${i}.lineTotal`, `Line ${i + 1}: invalid line total.`));
      return parsed;
    });
    if (issues.length) {
      throw new UnprocessableEntityException({ message: 'Some values could not be understood.', issues });
    }

    try {
      await this.db.tx(async (c) => {
        const po = await this.loadVisible(c, user, id, true);
        this.assertCreatorCanChange(user, po);
        await c.query(
          `UPDATE purchase_orders
              SET po_number = $2, po_date = $3, vendor_name = $4, document_total_paise = $5, updated_at = now()
            WHERE id = $1`,
          [id, header.poNumber, header.poDate, header.vendorName, header.documentTotalPaise],
        );
        await c.query('DELETE FROM po_line_items WHERE po_id = $1', [id]);
        await this.insertLines(c, id, lines);
      });
    } catch (err) {
      if (isDuplicatePoNumber(err)) throw duplicateError(header.poNumber);
      throw err;
    }
    return this.getDetail(user, id);
  }

  // ───────────────────────── status transitions ─────────────────────────

  /** DRAFT → SUBMITTED, or REJECTED → SUBMITTED (resubmit). Creator only, checks must pass. */
  async submit(user: AuthUser, id: string) {
    await this.db.tx(async (c) => {
      // FOR UPDATE: no edit can slip in between running the checks and the status change.
      const po = await this.loadVisible(c, user, id, true);
      this.assertCreatorCanChange(user, po);

      // Checks re-run here on what is STORED — whatever the browser claims.
      const result = runChecks(toCheckInput(po, await this.loadLines(c, id)));
      if (!result.ok) {
        throw new UnprocessableEntityException({
          message: 'Fix the highlighted problems before submitting.',
          issues: result.issues,
        });
      }

      const { rowCount } = await c.query(
        `UPDATE purchase_orders
            SET status = 'SUBMITTED', submitted_at = now(), decided_by = NULL, decided_at = NULL, updated_at = now()
          WHERE id = $1 AND created_by = $2 AND status IN ('DRAFT', 'REJECTED')`,
        [id, user.id],
      );
      if (rowCount !== 1) throw new ConflictException('This PO changed while you were submitting it. Please reload.');
      await this.logAction(c, id, user.id, po.status === 'REJECTED' ? 'RESUBMIT' : 'SUBMIT', po.status, 'SUBMITTED', null);
    });
    return this.getDetail(user, id);
  }

  /**
   * SUBMITTED → APPROVED / REJECTED. RULES 2, 3, 5, 6.
   * One conditional UPDATE carries all three conditions (right status, not the
   * creator), so two simultaneous approve clicks can't both succeed: the second
   * finds status already APPROVED and updates nothing.
   */
  async decide(user: AuthUser, id: string, decision: 'APPROVE' | 'REJECT', reason?: string) {
    const remark = reason?.trim() ?? null;
    if (decision === 'REJECT' && !remark) {
      throw new BadRequestException('A reason is required to reject a PO.');
    }
    const to: PoStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

    await this.db.tx(async (c) => {
      const { rowCount } = await c.query(
        `UPDATE purchase_orders
            SET status = $3, decided_by = $2, decided_at = now(), updated_at = now(),
                rejection_reason = $4
          WHERE id = $1 AND status = 'SUBMITTED' AND created_by <> $2`,
        [id, user.id, to, decision === 'REJECT' ? remark : null],
      );
      if (rowCount !== 1) {
        // Nothing changed — work out why, for a precise error.
        const po = await this.loadVisible(c, user, id); // 404 if they can't see it
        if (po.created_by === user.id) {
          throw new ForbiddenException('You cannot approve or reject a PO you created.');
        }
        throw new ConflictException(`This PO is already ${po.status}; only SUBMITTED POs can be approved or rejected.`);
      }
      await this.logAction(c, id, user.id, decision, 'SUBMITTED', to, remark);
    });
    return this.getDetail(user, id);
  }

  // ───────────────────────── reads ─────────────────────────

  async list(user: AuthUser, scope: 'mine' | 'review', status?: string) {
    if (scope === 'review' && !isApprover(user)) {
      throw new ForbiddenException('Only Approvers can see the review queue.');
    }
    const where =
      scope === 'mine'
        ? 'po.created_by = $1'
        : `po.status <> 'DRAFT'`; // Approvers: every creator's non-draft POs
    const params: unknown[] = scope === 'mine' ? [user.id] : [];
    let statusFilter = '';
    if (status) {
      params.push(status);
      statusFilter = ` AND po.status = $${params.length}`;
    }
    const { rows } = await this.db.query<PoRow & { creator_username: string; line_count: number }>(
      `SELECT po.*, u.username AS creator_username,
              (SELECT count(*)::int FROM po_line_items li WHERE li.po_id = po.id) AS line_count
         FROM purchase_orders po JOIN users u ON u.id = po.created_by
        WHERE ${where}${statusFilter}
        ORDER BY ${scope === 'review' ? `(po.status = 'SUBMITTED') DESC, po.submitted_at ASC NULLS LAST` : 'po.updated_at DESC'}
        LIMIT 500`,
      params,
    );
    return {
      items: rows.map((r) => ({
        id: r.id,
        poNumber: r.po_number,
        poDate: r.po_date,
        vendorName: r.vendor_name,
        documentTotal: paiseToDecimal(r.document_total_paise),
        status: r.status,
        createdBy: r.creator_username,
        isMine: r.created_by === user.id,
        lineCount: r.line_count,
        submittedAt: r.submitted_at,
        updatedAt: r.updated_at,
      })),
    };
  }

  async getDetail(user: AuthUser, id: string) {
    const po = await this.loadVisible(this.db, user, id);
    const lines = await this.loadLines(this.db, id);
    const { rows: history } = await this.db.query<{
      id: number; action: string; from_status: string | null; to_status: string; remark: string | null;
      created_at: Date; username: string; display_name: string;
    }>(
      `SELECT a.id, a.action, a.from_status, a.to_status, a.remark, a.created_at, u.username, u.display_name
         FROM po_actions a JOIN users u ON u.id = a.actor_id
        WHERE a.po_id = $1 ORDER BY a.id`,
      [id],
    );
    const { rows: creator } = await this.db.query<{ username: string; display_name: string }>(
      'SELECT username, display_name FROM users WHERE id = $1',
      [po.created_by],
    );
    const checks = runChecks(toCheckInput(po, lines));
    const mine = po.created_by === user.id;
    const canChange = mine && isCreator(user) && EDITABLE.includes(po.status);

    return {
      id: po.id,
      poNumber: po.po_number,
      poDate: po.po_date,
      vendorName: po.vendor_name,
      documentTotal: paiseToDecimal(po.document_total_paise),
      status: po.status,
      createdBy: creator[0]?.username,
      createdByName: creator[0]?.display_name,
      isMine: mine,
      extractionMethod: po.extraction_method,
      extractionNote: po.extraction_note,
      fileName: po.file_name,
      hasFile: !!po.file_path,
      rejectionReason: po.rejection_reason,
      submittedAt: po.submitted_at,
      decidedAt: po.decided_at,
      createdAt: po.created_at,
      updatedAt: po.updated_at,
      lineItems: lines.map((l) => ({
        sku: l.sku,
        description: l.description,
        quantity: milliToDecimal(l.quantityMilli),
        unitPrice: paiseToDecimal(l.unitPricePaise),
        lineTotal: paiseToDecimal(l.lineTotalPaise),
      })),
      checks: {
        ok: checks.ok,
        issues: checks.issues,
        warnings: checks.warnings,
        calculatedTotal: paiseToDecimal(checks.calculatedTotalPaise),
        totalsMatch: checks.totalsMatch,
        lineItemsChecked: checks.lineItemsChecked,
      },
      history: history.map((h) => ({
        id: h.id,
        action: h.action,
        fromStatus: h.from_status,
        toStatus: h.to_status,
        remark: h.remark,
        at: h.created_at,
        by: h.username,
        byName: h.display_name,
      })),
      // For the UI only — every one of these is re-checked by the server on the actual request.
      permissions: {
        canEdit: canChange,
        canSubmit: canChange,
        canDecide: isApprover(user) && !mine && po.status === 'SUBMITTED',
      },
    };
  }

  async fileUrl(user: AuthUser, id: string) {
    const po = await this.loadVisible(this.db, user, id);
    if (!po.file_path) throw new NotFoundException('No file is attached to this PO.');
    return { url: await this.storage.signedViewUrl(po.file_path), expiresInSeconds: 300 };
  }

  // ───────────────────────── helpers ─────────────────────────

  private async loadLines(c: Queryable, poId: string): Promise<ParsedLine[]> {
    const { rows } = await c.query<LineRow>(
      'SELECT line_no, sku, description, quantity, unit_price_paise, line_total_paise FROM po_line_items WHERE po_id = $1 ORDER BY line_no',
      [poId],
    );
    return rows.map((r) => ({
      sku: r.sku,
      description: r.description,
      quantityMilli: numericToMilli(r.quantity),
      unitPricePaise: r.unit_price_paise,
      lineTotalPaise: r.line_total_paise,
    }));
  }

  private async insertLines(c: PoolClient, poId: string, lines: ParsedLine[]) {
    for (const [i, l] of lines.entries()) {
      await c.query(
        `INSERT INTO po_line_items (po_id, line_no, sku, description, quantity, unit_price_paise, line_total_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [poId, i + 1, l.sku, l.description, milliToDecimal(l.quantityMilli), l.unitPricePaise, l.lineTotalPaise],
      );
    }
  }

  /** Append-only history; server time comes from the DB default (now()). */
  private async logAction(
    c: PoolClient, poId: string, actorId: string, action: string,
    from: PoStatus | null, to: PoStatus, remark: string | null,
  ) {
    await c.query(
      'INSERT INTO po_actions (po_id, actor_id, action, from_status, to_status, remark) VALUES ($1,$2,$3,$4,$5,$6)',
      [poId, actorId, action, from, to, remark],
    );
  }
}

/** Raw strings from a reader (text layer or OCR) → normalised values; unparseable → null. */
function parseExtracted(extracted: ExtractedPo) {
  const header = {
    poNumber: normalisePoNumber(extracted.poNumber),
    poDate: parseDateToIso(extracted.poDate),
    vendorName: clean(extracted.vendorName),
    documentTotalPaise: parseMoneyToPaise(extracted.documentTotal),
  };
  const lines: ParsedLine[] = extracted.lineItems.map((li) => ({
    sku: clean(li.sku),
    description: clean(li.description),
    quantityMilli: parseQuantityToMilli(li.quantity),
    unitPricePaise: parseMoneyToPaise(li.unitPrice),
    lineTotalPaise: parseMoneyToPaise(li.lineTotal),
  }));
  return { header, lines };
}

function toCheckInput(po: PoRow, lines: ParsedLine[]): PoForCheck {
  return {
    poNumber: po.po_number,
    poDate: po.po_date,
    vendorName: po.vendor_name,
    documentTotalPaise: po.document_total_paise,
    lineItems: lines,
  };
}

const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
const bad = (field: string, message: string): CheckIssue => ({ field, code: 'required', message });

function isDuplicatePoNumber(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && e.constraint === 'purchase_orders_po_number_key';
}

/** CHECK 5 — says the number exists, never whose PO it is or what's in it. */
function duplicateError(poNumber: string | null) {
  return new ConflictException({
    message: `PO number ${poNumber} already exists.`,
    issues: [{ field: 'poNumber', code: 'duplicate', message: `PO number ${poNumber} already exists.` }],
  });
}
