#!/usr/bin/env node
/**
 * Loads the demo data through the real HTTP API (upload → read PDF → checks →
 * submit/approve/reject), so every demo PO has a stored PDF and a genuine
 * action history. Run on an empty PO table (npm run db:reset-pos -- --yes).
 *
 *   BASE_URL=http://localhost:4000 npm run seed:demo
 *
 * Result:
 *   PO-2026-001  creator1   APPROVED   sample_1 (read from PDF, approved by approver1)
 *   PO-2026-003  creator2   DRAFT      sample_2 (read from PDF, total mismatch flagged → can't submit)
 *   PO-2026-005  creator1   SUBMITTED  sample_4 (garbled → typed in by hand), waiting for approver
 *   PO-2026-007  creator2   REJECTED   self-made PDF, rejected by approver1 with a reason
 *   PO-2026-008  lead1      SUBMITTED  self-made PDF; lead1 can't approve it, approver1 can
 *   PO-2026-009  creator1   DRAFT      self-made PDF, all checks pass, ready to submit
 * sample_3 is deliberately not loaded: uploading it shows the duplicate check (PO-2026-001).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const PASSWORD = process.env.SEED_USER_PASSWORD;
if (!PASSWORD) throw new Error('SEED_USER_PASSWORD is not set');
const DOCS = join(dirname(fileURLToPath(import.meta.url)), '../../../docs');

async function call(cookie, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return { json, res };
}

async function login(username) {
  const { res } = await call(null, 'POST', '/api/auth/login', { username, password: PASSWORD });
  return res.headers.get('set-cookie').split(';')[0];
}

async function upload(cookie, file) {
  const name = file.split('/').pop();
  const { json: u } = await call(cookie, 'POST', '/api/pos/upload-url', { fileName: name });
  const put = await fetch(u.signedUrl, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: readFileSync(join(DOCS, file)) });
  if (!put.ok) throw new Error(`storage PUT ${put.status}`);
  const { json: po } = await call(cookie, 'POST', '/api/pos', { filePath: u.path, fileName: name });
  console.log(`  uploaded ${name} → ${po.poNumber ?? '(no number)'} [${po.extractionMethod}] checks ${po.checks.ok ? 'pass' : 'FLAGGED'}`);
  return po;
}

const submit = (cookie, po) => call(cookie, 'POST', `/api/pos/${po.id}/submit`);
const approve = (cookie, po) => call(cookie, 'POST', `/api/pos/${po.id}/approve`);
const reject = (cookie, po, reason) => call(cookie, 'POST', `/api/pos/${po.id}/reject`, { reason });

const c1 = await login('creator1');
const c2 = await login('creator2');
const ap = await login('approver1');
const ld = await login('lead1');
console.log(`Seeding demo data on ${BASE}`);

const p001 = await upload(c1, 'sample_1_digital.pdf');
await submit(c1, p001);
await approve(ap, p001);
console.log('  PO-2026-001 submitted and approved');

const p003 = await upload(c2, 'sample_2_mismatch.pdf');
console.log(`  PO-2026-003 left as DRAFT (${p003.checks.issues.map((i) => i.code).join(', ')})`);

const p005 = await upload(c1, 'sample_4_garbled.pdf');
await call(c1, 'PUT', `/api/pos/${p005.id}`, {
  poNumber: 'PO-2026-005',
  poDate: '22/11/2026',
  vendorName: 'Green Leaf Naturals',
  documentTotal: 'Rs. 1,91,400.00',
  lineItems: [
    { sku: 'HY-305', description: 'Niacinamide Face Toner 150ml', quantity: '600', unitPrice: '88.00', lineTotal: '52,800.00' },
    { sku: 'HY-311', description: 'Ceramide Moisturiser 50g', quantity: '450', unitPrice: '132.00', lineTotal: '59,400.00' },
    { sku: 'MC-042', description: 'Coffee Lip Balm 4.5g', quantity: '1,200', unitPrice: '28.50', lineTotal: '34,200.00' },
    { sku: 'HY-320', description: 'Hyaluronic Sheet Mask 25ml', quantity: '1,000', unitPrice: '45.00', lineTotal: '45,000.00' },
  ],
});
await submit(c1, p005);
console.log('  PO-2026-005 typed in by hand and submitted');

const p007 = await upload(c2, 'extra-pos/po_2026_007_packaging.pdf');
await submit(c2, p007);
await reject(ap, p007, 'Carton rate for PK-110 is ₹14.50; the agreed rate is ₹13.80. Please confirm with Sunrise Packaging and resubmit.');
console.log('  PO-2026-007 submitted and rejected');

const p008 = await upload(ld, 'extra-pos/po_2026_008_bottles.pdf');
await submit(ld, p008);
console.log('  PO-2026-008 submitted by lead1');

await upload(c1, 'extra-pos/po_2026_009_finished_goods.pdf');
console.log('  PO-2026-009 left as DRAFT, ready to submit');

console.log('Done.');
