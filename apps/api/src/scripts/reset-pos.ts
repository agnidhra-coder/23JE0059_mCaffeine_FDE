/**
 * Dev/demo helper: deletes ALL purchase orders, line items and history
 * (e.g. test data from rules-e2e). Users are kept. Asks for an explicit flag.
 *
 * Note for audit discussions: TRUNCATE by the database owner bypasses the
 * append-only row trigger. The app's own DB user can't be stopped by triggers
 * it owns; a production setup would give the app a role without TRUNCATE.
 *
 * Usage: npm run db:reset-pos -- --yes
 */
import { Client } from 'pg';

async function main() {
  if (!process.argv.includes('--yes')) {
    console.log('This deletes every PO. Re-run with --yes to confirm.');
    return;
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('TRUNCATE po_actions, po_line_items, purchase_orders');
    console.log('All POs removed. (PDFs in storage are not deleted.)');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
