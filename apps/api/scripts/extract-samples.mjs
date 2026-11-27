#!/usr/bin/env node
// Runs the real extraction (compiled dist/) on PDFs and prints the result plus
// the same checks the app runs. Usage: npm run build && node scripts/extract-samples.mjs [files...]
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ExtractionService } = require('../dist/extraction/extraction.service.js');
const { runChecks } = require('../dist/po/checks.js');
const p = require('../dist/po/parsing.js');

const docs = join(dirname(fileURLToPath(import.meta.url)), '../../../docs');
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(docs).filter((f) => f.startsWith('sample_')).map((f) => join(docs, f));

const svc = new ExtractionService();
for (const f of files) {
  const r = await svc.extract(readFileSync(f));
  const check = runChecks({
    poNumber: p.normalisePoNumber(r.poNumber),
    poDate: p.parseDateToIso(r.poDate),
    vendorName: r.vendorName,
    documentTotalPaise: p.parseMoneyToPaise(r.documentTotal),
    lineItems: r.lineItems.map((l) => ({
      quantityMilli: p.parseQuantityToMilli(l.quantity),
      unitPricePaise: p.parseMoneyToPaise(l.unitPrice),
      lineTotalPaise: p.parseMoneyToPaise(l.lineTotal),
    })),
  });
  console.log(`\n=== ${basename(f)}  [${r.method}]`);
  console.log(`note: ${r.note}`);
  console.log(`po=${r.poNumber} date=${r.poDate} vendor=${r.vendorName} total=${r.documentTotal}`);
  for (const l of r.lineItems) console.log(`  ${l.sku} | ${l.description} | ${l.quantity} | ${l.unitPrice} | ${l.lineTotal}`);
  console.log(`checks: ok=${check.ok} calculated=${check.calculatedTotalPaise} totalsMatch=${check.totalsMatch}`);
  for (const i of check.issues) console.log(`  ! ${i.field}: ${i.message}`);
  for (const w of check.warnings) console.log(`  ~ ${w}`);
}
