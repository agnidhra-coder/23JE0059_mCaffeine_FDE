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
 *   (no number)  creator1   DRAFT      sample_4 (garbled text layer) — press "Run OCR" to read it as PO-2026-005
 *   PO-2026-007  creator2   REJECTED   self-made PDF, rejected by approver1 with a reason
 *   PO-2026-008  lead1      SUBMITTED  self-made PDF; lead1 can't approve it, approver1 can
 *   PO-2026-009  creator1   SUBMITTED  self-made PDF, waiting for approver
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

// Left unread on purpose: open it as creator1 and press "Run OCR" (browser OCR fills PO-2026-005).
await upload(c1, 'sample_4_garbled.pdf');
console.log('  sample_4 left as an unread DRAFT for the OCR demo');

const p007 = await upload(c2, 'extra-pos/po_2026_007_packaging.pdf');
await submit(c2, p007);
await reject(ap, p007, 'Carton rate for PK-110 is ₹14.50; the agreed rate is ₹13.80. Please confirm with Sunrise Packaging and resubmit.');
console.log('  PO-2026-007 submitted and rejected');

const p008 = await upload(ld, 'extra-pos/po_2026_008_bottles.pdf');
await submit(ld, p008);
console.log('  PO-2026-008 submitted by lead1');

const p009 = await upload(c1, 'extra-pos/po_2026_009_finished_goods.pdf');
await submit(c1, p009);
console.log('  PO-2026-009 submitted by creator1');

console.log('Done.');
