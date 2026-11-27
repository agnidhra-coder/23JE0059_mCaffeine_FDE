/**
 * Creates (or resets the password of) the four test users from the brief.
 * The password comes from SEED_USER_PASSWORD so no credential lives in code.
 * Usage: SEED_USER_PASSWORD=... npm run db:seed
 */
import bcrypt from 'bcryptjs';
import { Client } from 'pg';

const USERS = [
  { username: 'creator1', display_name: 'Creator One', roles: ['CREATOR'] },
  { username: 'creator2', display_name: 'Creator Two', roles: ['CREATOR'] },
  { username: 'approver1', display_name: 'Approver One', roles: ['APPROVER'] },
  { username: 'lead1', display_name: 'Lead One', roles: ['CREATOR', 'APPROVER'] },
];

async function main() {
  const url = process.env.DATABASE_URL;
  const password = process.env.SEED_USER_PASSWORD;
  if (!url) throw new Error('DATABASE_URL is not set');
  if (!password || password.length < 8) throw new Error('SEED_USER_PASSWORD (min 8 chars) is not set');

  const client = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const hash = await bcrypt.hash(password, 10);
    for (const u of USERS) {
      await client.query(
        `INSERT INTO users (username, display_name, password_hash, roles)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (username) DO UPDATE
           SET password_hash = EXCLUDED.password_hash, roles = EXCLUDED.roles, display_name = EXCLUDED.display_name`,
        [u.username, u.display_name, hash, u.roles],
      );
      console.log(`Seeded ${u.username} [${u.roles.join('+')}]`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
