// Backfill payments.interest_month ("Interest For") from the month written in each payment's Notes.
//
//   node scripts/backfill-interest-month.mjs            preview only (changes nothing)
//   node scripts/backfill-interest-month.mjs --apply    write the changes
//
// Reads DATABASE_URL from the environment or .env.local. Take a backup first:
//   node scripts/backup-db.mjs
//
// Month formats recognised in notes: "Nov", "November", "Nov 2026", "Nov '26", "Nov-26",
// "11/2026", "11/26", "2026-11". When a note gives no year, the year is taken from the payment
// date: the latest such month on or before the payment's month (interest for M is paid in M+1).
// A note that names more than one month, or none, is listed and left alone.
import { neon } from '@neondatabase/serverless';
import { config } from 'dotenv';

config({ path: '.env.local' });
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (checked the environment and .env.local).');
  process.exit(1);
}
const apply = process.argv.includes('--apply');
const sql = neon(url);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NAME = '(jan(?:uary)?|feb(?:ruary|raury)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const pad = m => String(m).padStart(2, '0');
const fullYear = y => (y.length === 2 ? 2000 + Number(y) : Number(y));

/** Year for a month named without one: the latest occurrence on or before the payment's month. */
function inferYear(month, payDate) {
  const py = payDate.getUTCFullYear();
  const pm = payDate.getUTCMonth() + 1;
  return month <= pm ? py : py - 1;
}

/** All distinct 'YYYY-MM' months named in a note. */
function monthsInNote(note, payDate) {
  const found = new Set();
  let text = note.toLowerCase();
  // Drop the auto-added split text; its months are already on the row.
  text = text.replace(/part \d+ of \d+ of one deposit \(interest for [^)]*\)/g, ' ');

  // 2026-11
  for (const m of text.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])\b/g)) found.add(`${m[1]}-${m[2]}`);
  text = text.replace(/\b20\d{2}-(0[1-9]|1[0-2])(-\d{1,2})?\b/g, ' ');

  // 11/2026 or 11/26 (but not full dates like 11/05/2026)
  for (const m of text.matchAll(/(?<![\d/])(0?[1-9]|1[0-2])\/(20\d{2}|\d{2})(?![\d/])/g)) {
    found.add(`${fullYear(m[2])}-${pad(m[1])}`);
  }

  // Month names, with an optional year after them
  // Month names, with an optional year after them — also "July Month Interest 2026" / "May Month Intrest 2025".
  const re = new RegExp(`\\b${NAME}\\b\\.?(?:\\s+month)?(?:\\s+in(?:te)?rest)?(?:[\\s,'’-]*(20\\d{2})\\b)?`, 'g');
  for (const m of text.matchAll(re)) {
    const month = MONTHS.indexOf(m[1].slice(0, 3)) + 1;
    const year = m[2] ? fullYear(m[2]) : inferYear(month, payDate);
    found.add(`${year}-${pad(month)}`);
  }
  return [...found].sort();
}

// Notes with a typo in the month or year, confirmed by hand (payment id → correct month).
const OVERRIDES = {
  52:  '2024-12', // note says Dec 2025, paid 2024-12-02
  64:  '2025-12', // note says Dec 2026, paid 2025-12-01
  65:  '2026-01', // note says Jan 2025 (#53 has Jan 2025), paid 2026-01-02
  381: '2026-10', // note says Sep 2026 (#332 has Sep 2026), paid 2026-10-01
  379: '2026-10', // note says Sep 2026 (#333 has Sep 2026), paid 2026-10-02
  42:  '2026-01', // note says Jan 2025 (#30 has Jan 2025), paid 2026-02-05
  168: '2025-03', // note says May 2025 (#171 has May 2025), paid 2025-04-15
};

const rows = await sql`
  SELECT p.id, p.loan_id, l.loan_number, p.payment_date, p.notes,
         TO_CHAR(p.interest_month, 'YYYY-MM') AS interest_month
  FROM payments p JOIN loans l ON l.id = p.loan_id
  WHERE p.notes IS NOT NULL AND TRIM(p.notes) <> ''
  ORDER BY l.loan_number, p.payment_date, p.id
`;

const updates = [];
const unchanged = [];
const skipped = [];
for (const r of rows) {
  const payDate = new Date(r.payment_date);
  const fixed = OVERRIDES[r.id];
  const months = fixed ? [fixed] : monthsInNote(r.notes, payDate);
  const ymd = payDate.toISOString().slice(0, 10);
  const line = `#${r.id}  loan ${r.loan_number ?? r.loan_id}  ${ymd}  now: ${r.interest_month ?? '—'}${fixed ? '  [corrected]' : ''}`;
  if (months.length !== 1) {
    skipped.push(`${line}  found: ${months.join(', ') || 'none'}  notes: ${JSON.stringify(r.notes)}`);
  } else if (months[0] === r.interest_month) {
    unchanged.push(line);
  } else {
    updates.push({ id: r.id, month: months[0], line: `${line}  →  ${months[0]}  notes: ${JSON.stringify(r.notes)}` });
  }
}

console.log(`\nPayments with notes: ${rows.length}`);
console.log(`\n=== Will update (${updates.length}) ===`);
updates.forEach(u => console.log(u.line));
console.log(`\n=== Already correct (${unchanged.length}) ===`);
console.log(`\n=== Skipped: no month or more than one month in notes (${skipped.length}) ===`);
skipped.forEach(s => console.log(s));

if (!apply) {
  console.log('\nPreview only. Nothing was changed. Run again with --apply to write the updates.');
  process.exit(0);
}

for (const u of updates) {
  await sql`UPDATE payments SET interest_month = ${`${u.month}-01`} WHERE id = ${u.id}`;
}
console.log(`\nUpdated ${updates.length} payment(s).`);
