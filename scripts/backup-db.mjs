// Read-only backup: exports every table in the public schema to JSON files.
//
//   node scripts/backup-db.mjs                 (uses DATABASE_URL from .env.local)
//   DATABASE_URL=postgres://... node scripts/backup-db.mjs
//
// Writes backups/<timestamp>/<table>.json plus manifest.json with row counts.
// The output contains borrower PII and password hashes — keep it private (backups/ is git-ignored).
import { neon } from '@neondatabase/serverless';
import { config } from 'dotenv';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

config({ path: '.env.local' });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (checked the environment and .env.local).');
  process.exit(1);
}

const sql = neon(url);
const host = new URL(url).host;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = join('backups', stamp);
mkdirSync(dir, { recursive: true });

const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  ORDER BY table_name
`;

const manifest = { database_host: host, taken_at: new Date().toISOString(), tables: {} };
for (const { table_name } of tables) {
  // Identifier comes from information_schema; quote it for safety.
  const rows = await sql.query(`SELECT * FROM "${table_name.replace(/"/g, '""')}"`);
  writeFileSync(join(dir, `${table_name}.json`), JSON.stringify(rows, null, 2));
  manifest.tables[table_name] = rows.length;
  console.log(`${table_name.padEnd(28)} ${rows.length} rows`);
}
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nBackup of ${host} written to ${dir}`);
