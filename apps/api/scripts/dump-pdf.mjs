#!/usr/bin/env node
// Debug helper: prints every text item of page 1 with its x, y and width.
// Usage: node scripts/dump-pdf.mjs path/to/file.pdf
import { readFileSync } from 'node:fs';
import { getDocumentProxy } from 'unpdf';

const pdf = await getDocumentProxy(new Uint8Array(readFileSync(process.argv[2])));
console.log(`pages: ${pdf.numPages}`);
const page = await pdf.getPage(1);
const { items } = await page.getTextContent();
for (const it of items) {
  if (!it.str.trim()) continue;
  console.log(Math.round(it.transform[4]), Math.round(it.transform[5]), Math.round(it.width), JSON.stringify(it.str));
}
