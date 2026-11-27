/**
 * Dev/demo helper: deletes ALL purchase orders, line items and history, and
 * every uploaded PDF in the storage bucket (e.g. leftovers from rules-e2e).
 * Users are kept. Asks for an explicit flag.
 *
 * Note for audit discussions: TRUNCATE by the database owner bypasses the
 * append-only row trigger. The app's own DB user can't be stopped by triggers
 * it owns; a production setup would give the app a role without TRUNCATE.
 *
 * Usage: npm run db:reset-pos -- --yes
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';

async function main() {
  if (!process.argv.includes('--yes')) {
    console.log('This deletes every PO and uploaded PDF. Re-run with --yes to confirm.');
    return;
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('TRUNCATE po_actions, po_line_items, purchase_orders');
    console.log('All POs removed.');
  } finally {
    await client.end();
  }

  const bucket = process.env.STORAGE_BUCKET!;
  const storage = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  }).storage.from(bucket);
  const { data: folders, error } = await storage.list('uploads', { limit: 1000 });
  if (error) throw error;
  let removed = 0;
  for (const folder of folders ?? []) {
    for (;;) {
      const { data: files } = await storage.list(`uploads/${folder.name}`, { limit: 100 });
      if (!files?.length) break;
      await storage.remove(files.map((f) => `uploads/${folder.name}/${f.name}`));
      removed += files.length;
    }
  }
  console.log(`Removed ${removed} PDFs from storage.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
