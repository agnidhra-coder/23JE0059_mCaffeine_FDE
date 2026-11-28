#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = (process.env.BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const PASSWORD = process.env.SEED_USER_PASSWORD;
if (!PASSWORD) throw new Error('SEED_USER_PASSWORD is not set');
const DOCS = join(dirname(fileURLToPath(import.meta.url)), '../../../docs');
const pdfFile = (name) => readFileSync(join(DOCS, name));
// Garbled sample → always an empty manual DRAFT, so test POs never collide on PO number.
const SAMPLE = pdfFile('sample_4_garbled.pdf');
const RUN = Date.now().toString(36).toUpperCase();

let passed = 0;
let failed = 0;
function expect(name, cond, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name} ${detail}`); }
}

async function call(cookie, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* 204 */ }
  return { status: res.status, body: json, setCookie: res.headers.get('set-cookie') };
}

async function login(username, password = PASSWORD) {
  const r = await call(null, 'POST', '/api/auth/login', { username, password });
  return { ...r, cookie: r.setCookie?.split(';')[0] };
}

async function uploadPdf(cookie, bytes, fileName = 'test.pdf') {
  const u = await call(cookie, 'POST', '/api/pos/upload-url', { fileName });
  if (u.status !== 200) throw new Error(`upload-url ${u.status} ${JSON.stringify(u.body)}`);
  const put = await fetch(u.body.signedUrl, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: bytes });
  if (!put.ok) throw new Error(`storage PUT ${put.status} ${await put.text()}`);
  return call(cookie, 'POST', '/api/pos', { filePath: u.body.path, fileName });
}

async function newPo(cookie, fields) {
  const c = await uploadPdf(cookie, SAMPLE);
  if (c.status !== 201) throw new Error(`create ${c.status} ${JSON.stringify(c.body)}`);
  if (!fields) return c.body;
  const e = await call(cookie, 'PUT', `/api/pos/${c.body.id}`, fields);
  if (e.status !== 200) throw new Error(`edit ${e.status} ${JSON.stringify(e.body)}`);
  return e.body;
}

const good = (n) => ({
  poNumber: `TEST-${RUN}-${n}`,
  poDate: '15-11-2026',
  vendorName: 'ABC Industries',
  documentTotal: '₹1,24,500.00',
  lineItems: [
    { sku: 'MC-001', description: 'Body Wash 200ml', quantity: '500', unitPrice: '₹120.00', lineTotal: '₹60,000.00' },
    { sku: 'MC-014', description: 'Coffee Face Scrub 100g', quantity: '300', unitPrice: '95', lineTotal: '28,500' },
    { sku: 'HY-203', description: 'Sunscreen SPF50 50ml', quantity: '200', unitPrice: 'Rs. 180', lineTotal: 'INR 36,000' },
  ],
});

console.log(`Testing ${BASE} (run ${RUN})\n`);

console.log('Rule 1 — no valid login → 401');
expect('GET /api/pos without cookie → 401', (await call(null, 'GET', '/api/pos')).status === 401);
expect('forged cookie → 401', (await call('po_session=abc.def.ghi', 'GET', '/api/pos')).status === 401);
expect('wrong password → 401', (await login('creator1', 'wrong-password')).status === 401);
expect('unknown user → 401 (same message)', (await login('nobody')).body?.message === 'Invalid username or password.');
expect('/health is public → 200', (await call(null, 'GET', '/health')).status === 200);

const c1 = (await login('creator1')).cookie;
const c2 = (await login('creator2')).cookie;
const ap = (await login('approver1')).cookie;
const ld = (await login('lead1')).cookie;
expect('all four test users can log in', c1 && c2 && ap && ld);
expect('password hash never returned', !JSON.stringify((await call(c1, 'GET', '/api/auth/me')).body).includes('hash'));

console.log('\nChecks on submit (server re-runs them)');
const A = await newPo(c1, { ...good(1), documentTotal: '₹1,42,500.00' }); // sample 2 mismatch
expect('new PO is DRAFT', A.status === 'DRAFT');
expect('mismatch flagged on save (totalsMatch=false)', A.checks.totalsMatch === false);
let r = await call(c1, 'POST', `/api/pos/${A.id}/submit`);
expect('submit with wrong total → 422', r.status === 422, JSON.stringify(r.body));
expect('422 names the field documentTotal', r.body?.issues?.some((i) => i.field === 'documentTotal'));
r = await call(c1, 'PUT', `/api/pos/${A.id}`, { ...good(1), lineItems: [{ ...good(1).lineItems[0], quantity: 'lots' }] });
expect('unparseable quantity → 422 with field', r.status === 422 && r.body.issues[0].field === 'lineItems.0.quantity');
r = await call(c1, 'PUT', `/api/pos/${A.id}`, good(1));
expect('fixed values accepted, all money formats parsed the same', r.status === 200 && r.body.checks.ok && r.body.documentTotal === '124500.00');
expect('date stored as ISO', r.body.poDate === '2026-11-15');

console.log('\nRule 4 — creators only see/change their own POs');
expect('creator2 GET creator1 PO → 404', (await call(c2, 'GET', `/api/pos/${A.id}`)).status === 404);
expect('creator2 PUT creator1 PO → 404', (await call(c2, 'PUT', `/api/pos/${A.id}`, good(1))).status === 404);
expect('creator2 submit creator1 PO → 404', (await call(c2, 'POST', `/api/pos/${A.id}/submit`)).status === 404);
expect('creator2 file link of creator1 PO → 404', (await call(c2, 'GET', `/api/pos/${A.id}/file`)).status === 404);
expect("creator2's list doesn't include it", !(await call(c2, 'GET', '/api/pos')).body.items.some((p) => p.id === A.id));
expect('approver cannot see a DRAFT → 404', (await call(ap, 'GET', `/api/pos/${A.id}`)).status === 404);
expect('invalid id → 400', (await call(c1, 'GET', '/api/pos/not-a-uuid')).status === 400);

r = await call(c1, 'POST', `/api/pos/${A.id}/submit`);
expect('creator submits → SUBMITTED', r.status === 200 && r.body.status === 'SUBMITTED');
expect('SUBMITTED is locked: edit → 409', (await call(c1, 'PUT', `/api/pos/${A.id}`, good(1))).status === 409);
expect('double submit → 409', (await call(c1, 'POST', `/api/pos/${A.id}/submit`)).status === 409);

console.log('\nRule 2 — only Approvers approve/reject');
expect('creator1 approve → 403', (await call(c1, 'POST', `/api/pos/${A.id}/approve`)).status === 403);
expect('creator2 reject → 403', (await call(c2, 'POST', `/api/pos/${A.id}/reject`, { reason: 'x' })).status === 403);
expect('creator2 review queue → 403', (await call(c2, 'GET', '/api/pos?scope=review')).status === 403);

console.log('\nRule 7 — approvers see SUBMITTED from all creators, cannot edit');
expect('approver queue includes it', (await call(ap, 'GET', '/api/pos?scope=review')).body.items.some((p) => p.id === A.id));
expect('approver GET → 200', (await call(ap, 'GET', `/api/pos/${A.id}`)).status === 200);
expect('approver PUT → 403', (await call(ap, 'PUT', `/api/pos/${A.id}`, good(1))).status === 403);

console.log('\nRule 6 — reject needs a reason');
expect('no reason → 400', (await call(ap, 'POST', `/api/pos/${A.id}/reject`, {})).status === 400);
expect('blank reason → 400', (await call(ap, 'POST', `/api/pos/${A.id}/reject`, { reason: '   ' })).status === 400);
r = await call(ap, 'POST', `/api/pos/${A.id}/reject`, { reason: 'Rate for MC-001 should be ₹115' });
expect('reject with reason → REJECTED', r.status === 200 && r.body.status === 'REJECTED' && r.body.rejectionReason);

console.log('\nResubmit flow');
r = await call(c1, 'PUT', `/api/pos/${A.id}`, { ...good(1), documentTotal: '122000', lineItems: [{ ...good(1).lineItems[0], unitPrice: '115', lineTotal: '57500' }, ...good(1).lineItems.slice(1)] });
expect('REJECTED PO is editable by creator', r.status === 200, JSON.stringify(r.body));
r = await call(c1, 'POST', `/api/pos/${A.id}/submit`);
expect('resubmit → SUBMITTED', r.status === 200 && r.body.status === 'SUBMITTED');

console.log('\nRule 5 — only SUBMITTED can be decided; no second approve');
r = await call(ap, 'POST', `/api/pos/${A.id}/approve`);
expect('approve → APPROVED', r.status === 200 && r.body.status === 'APPROVED');
expect('second approve → 409', (await call(ap, 'POST', `/api/pos/${A.id}/approve`)).status === 409);
expect('reject after approve → 409', (await call(ap, 'POST', `/api/pos/${A.id}/reject`, { reason: 'late' })).status === 409);
expect('APPROVED is final: edit → 409', (await call(c1, 'PUT', `/api/pos/${A.id}`, good(1))).status === 409);

console.log('\nAction history');
const hist = (await call(c1, 'GET', `/api/pos/${A.id}`)).body.history.map((h) => h.action).join(',');
expect('history = CREATE,SUBMIT,REJECT,RESUBMIT,APPROVE', hist === 'CREATE,SUBMIT,REJECT,RESUBMIT,APPROVE', hist);
const histFull = (await call(c1, 'GET', `/api/pos/${A.id}`)).body.history;
expect('each entry has who + server time', histFull.every((h) => h.by && h.at));
expect('reject remark stored', histFull.find((h) => h.action === 'REJECT')?.remark?.includes('₹115'));

console.log('\nRule 3 — nobody approves their own PO (lead1 = Creator + Approver)');
const B = await newPo(ld, good(2));
await call(ld, 'POST', `/api/pos/${B.id}/submit`);
expect('lead1 approve own PO → 403', (await call(ld, 'POST', `/api/pos/${B.id}/approve`)).status === 403);
expect('lead1 reject own PO → 403', (await call(ld, 'POST', `/api/pos/${B.id}/reject`, { reason: 'x' })).status === 403);
expect('lead1 UI flag canDecide=false on own PO', (await call(ld, 'GET', `/api/pos/${B.id}`)).body.permissions.canDecide === false);
const C = await newPo(c1, good(3));
await call(c1, 'POST', `/api/pos/${C.id}/submit`);
expect("lead1 can approve someone else's PO", (await call(ld, 'POST', `/api/pos/${C.id}/approve`)).status === 200);

console.log('\nAtomic approve — two clicks at once');
const D = await newPo(c2, good(4));
await call(c2, 'POST', `/api/pos/${D.id}/submit`);
const both = await Promise.all([call(ap, 'POST', `/api/pos/${D.id}/approve`), call(ld, 'POST', `/api/pos/${D.id}/approve`)]);
const codes = both.map((x) => x.status).sort().join(',');
expect('exactly one succeeds (200,409)', codes === '200,409', codes);
expect('only one APPROVE in history', (await call(ap, 'GET', `/api/pos/${D.id}`)).body.history.filter((h) => h.action === 'APPROVE').length === 1);

console.log('\nCheck 5 — duplicate PO numbers (any status, any creator)');
const E = await newPo(c2);
r = await call(c2, 'PUT', `/api/pos/${E.id}`, { ...good(1), poNumber: ` test-${RUN.toLowerCase()}-1 ` });
expect("creator2 reusing creator1's PO number → 409", r.status === 409, JSON.stringify(r.body));
expect('message says it exists, without revealing owner', /already exists/.test(r.body?.message) && !/creator1/.test(JSON.stringify(r.body)));

console.log('\nFiles');
r = await call(c1, 'GET', `/api/pos/${A.id}/file`);
expect('creator gets a signed link', r.status === 200 && r.body.url?.startsWith('http'));
const pdf = await fetch(r.body.url);
expect('link serves the original PDF', pdf.ok && (await pdf.arrayBuffer()).byteLength === SAMPLE.length);
const u = await call(c2, 'POST', '/api/pos/upload-url', { fileName: 'x.pdf' });
expect("cannot claim another user's upload path", (await call(c1, 'POST', '/api/pos', { filePath: u.body.path, fileName: 'x.pdf' })).status === 403);

console.log('\nPart 1 — reading the sample PDFs through the API');
r = await uploadPdf(c1, pdfFile('sample_1_digital.pdf'), 'sample_1_digital.pdf');
if (r.status === 201) {
  expect('sample 1 → text_layer, 5 line items, totals match', r.body.extractionMethod === 'text_layer' && r.body.lineItems.length === 5 && r.body.checks.totalsMatch === true && r.body.poNumber === 'PO-2026-001');
  expect('sample 1 → description wrap joined', r.body.lineItems[3].description.endsWith('Walnut Shell 250g'));
} else {
  expect('sample 1 → already loaded earlier (409 duplicate)', r.status === 409);
}
r = await uploadPdf(c2, pdfFile('sample_3_resent.pdf'), 'sample_3_resent.pdf');
expect('sample 3 (re-sent PO-2026-001, other creator) → 409 duplicate', r.status === 409 && /already exists/.test(r.body?.message), JSON.stringify(r.body));
r = await uploadPdf(c2, pdfFile('sample_2_mismatch.pdf'), 'sample_2_mismatch.pdf');
if (r.status === 201) {
  expect('sample 2 → total mismatch flagged on documentTotal', r.body.checks.totalsMatch === false && r.body.checks.issues.some((i) => i.code === 'po_maths'));
  expect('sample 2 → submit blocked (422)', (await call(c2, 'POST', `/api/pos/${r.body.id}/submit`)).status === 422);
} else {
  expect('sample 2 → already loaded earlier (409 duplicate)', r.status === 409);
}
r = await uploadPdf(c1, SAMPLE, 'sample_4_garbled.pdf');
expect('sample 4 → manual, empty form, clear message', r.status === 201 && r.body.extractionMethod === 'manual' && r.body.poNumber === null && /garbled/.test(r.body.extractionNote));
expect('non-PDF upload rejected', (await uploadPdf(c1, Buffer.from('hello, not a pdf'), 'x.pdf')).status === 400);

console.log('\nOCR endpoint — same rules as editing, same parser and checks');
const phrase = (text, x, y) => { let cx = x; return text.split(' ').map((t) => { const w = { text: t, x: cx, y, w: t.length * 5.5, h: 10, conf: 92 }; cx += w.w + 3; return w; }); };
const ocrPages = (poNo) => [{
  width: 595, height: 842, words: [
    ...phrase('Purchase Order No.', 60, 120), ...phrase('Order Date', 270, 120),
    ...phrase(poNo, 60, 136), ...phrase('22/11/2026', 270, 136),
    ...phrase('SUPPLIER', 60, 190), ...phrase('Green Leaf Naturals', 60, 206),
    ...phrase('Item Code', 95, 320), ...phrase('Item Description', 175, 320), ...phrase('Qty', 440, 320), ...phrase('Rate (Rs.)', 490, 320), ...phrase('Amount (Rs.)', 590, 320),
    ...phrase('HY-305', 95, 345), ...phrase('Niacinamide Face Toner 150ml', 175, 345), ...phrase('6OO', 445, 345), ...phrase('88.00', 505, 345), ...phrase('52,800.00', 610, 345),
    ...phrase('Grand Total', 480, 410), ...phrase('Rs. 52,800.00', 580, 410),
  ],
}];
const O = await newPo(c1); // garbled sample → manual DRAFT
expect("creator2 OCR on creator1's PO → 404", (await call(c2, 'POST', `/api/pos/${O.id}/ocr`, { pages: ocrPages(`TEST-${RUN}-O`) })).status === 404);
expect('approver OCR → 403', (await call(ap, 'POST', `/api/pos/${O.id}/ocr`, { pages: ocrPages(`TEST-${RUN}-O`) })).status === 403);
expect('OCR with unreadable words → 422', (await call(c1, 'POST', `/api/pos/${O.id}/ocr`, { pages: [{ width: 595, height: 842, words: phrase('×¸÷ ¿«°×¦¶ U«¿¦®¸÷¿°§¯ ×C±¿§¨°¤¤¦ ¶÷¯°·¨¨¸ «¬¬Y¶ ·A÷¤¶T¨©', 50, 50) }] })).status === 422);
expect('OCR payload is validated (bad numbers → 400)', (await call(c1, 'POST', `/api/pos/${O.id}/ocr`, { pages: [{ width: 'x', height: 842, words: [] }] })).status === 400);
r = await call(c1, 'POST', `/api/pos/${O.id}/ocr`, { pages: ocrPages(`TEST-${RUN}-O`) });
expect('owner OCR → 200, method ocr, fields parsed, "6OO" fixed to 600, checks pass',
  r.status === 200 && r.body.extractionMethod === 'ocr' && r.body.poNumber === `TEST-${RUN}-O` && r.body.lineItems[0]?.quantity === '600' && r.body.checks.ok, JSON.stringify(r.body).slice(0, 300));
expect('second OCR on an already-OCR\'d PO is still allowed (re-run)', (await call(c1, 'POST', `/api/pos/${O.id}/ocr`, { pages: ocrPages(`TEST-${RUN}-O`) })).status === 200);
await call(c1, 'POST', `/api/pos/${O.id}/submit`);
expect('OCR on a SUBMITTED PO → 409', (await call(c1, 'POST', `/api/pos/${O.id}/ocr`, { pages: ocrPages(`TEST-${RUN}-O`) })).status === 409);

console.log('\nDeleting drafts — only your own, only never-submitted');
const X = await newPo(c1);
expect('list marks own draft canDelete', (await call(c1, 'GET', '/api/pos')).body.items.find((p) => p.id === X.id)?.canDelete === true);
expect("creator2 delete creator1's draft → 404", (await call(c2, 'DELETE', `/api/pos/${X.id}`)).status === 404);
expect('approver delete → 403', (await call(ap, 'DELETE', `/api/pos/${X.id}`)).status === 403);
expect('delete a SUBMITTED PO → 409', (await call(c1, 'DELETE', `/api/pos/${O.id}`)).status === 409);
expect('delete an APPROVED PO → 409', (await call(c1, 'DELETE', `/api/pos/${A.id}`)).status === 409);
expect('list marks submitted PO not deletable', (await call(c1, 'GET', '/api/pos')).body.items.find((p) => p.id === A.id)?.canDelete === false);
expect('own draft → 204', (await call(c1, 'DELETE', `/api/pos/${X.id}`)).status === 204);
expect('deleted draft is gone → 404', (await call(c1, 'GET', `/api/pos/${X.id}`)).status === 404);
expect('second delete → 404', (await call(c1, 'DELETE', `/api/pos/${X.id}`)).status === 404);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
