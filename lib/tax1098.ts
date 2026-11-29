/* Form 1098 (Mortgage Interest Statement): generation, review workflow, borrower access and
 * IRS export. NOT a 'use server' module — server actions in app/actions/tax.ts check
 * permissions and call these.
 *
 * Terminology: on the 1098 the lender is the "recipient" (it files the form) and the borrower
 * is the "payer" (it gets Copy B). This code says lender/borrower throughout. */

import crypto from 'crypto';
import { sql } from './db';
import {
  EMPTY_LENDER, TAX_THRESHOLD, formatTin, reviewChecks, type BoxEdits, type Candidate, type Lender, type TaxForm, type TaxFormStatus,
} from './tax1098-shared';

export * from './tax1098-shared';

const LOCK_AFTER = 5;

/* ── Lender (filer) details ──────────────────────────────────── */

export async function getLender(): Promise<Lender> {
  const [r] = await sql`SELECT value FROM app_settings WHERE key = 'lender_1098'`;
  return { ...EMPTY_LENDER, ...((r?.value as Partial<Lender>) ?? {}) };
}

export async function saveLender(l: Lender, by: string): Promise<void> {
  const value = JSON.stringify(l);
  await sql`
    INSERT INTO app_settings (key, value, updated_at, updated_by)
    VALUES ('lender_1098', ${value}::jsonb, NOW(), ${by})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by
  `;
}

/* ── Helpers ─────────────────────────────────────────────────── */

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');
const str = (v: unknown) => (v == null ? '' : String(v)).trim();
const num = (v: unknown) => Number(v ?? 0) || 0;
const normAddr = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');

/* ── Forms ───────────────────────────────────────────────────── */

const SELECT_FORM = `
  SELECT t.*,
         TO_CHAR(t.box3_origination, 'YYYY-MM-DD')  AS box3_ymd,
         TO_CHAR(t.box11_acquisition, 'YYYY-MM-DD') AS box11_ymd,
         b.edelivery_consent_at AS consent_at, b.edelivery_withdrawn_at AS consent_withdrawn_at
  FROM tax_forms t JOIN borrowers b ON b.id = t.borrower_id`;

const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

function toForm(r: Record<string, unknown>): TaxForm {
  return {
    id: r.id as number,
    tax_year: r.tax_year as number,
    loan_id: r.loan_id as number,
    borrower_id: r.borrower_id as number,
    status: r.status as TaxFormStatus,
    corrected: !!r.corrected,
    corrects_id: (r.corrects_id as number) ?? null,
    box1_interest: num(r.box1_interest),
    box2_principal: num(r.box2_principal),
    box3_origination: (r.box3_ymd as string) ?? null,
    box4_refund: num(r.box4_refund),
    box5_mip: num(r.box5_mip),
    box6_points: num(r.box6_points),
    box7_same_address: !!r.box7_same_address,
    box8_property: (r.box8_property as string) ?? null,
    box9_properties: (r.box9_properties as number) ?? null,
    box10_other: (r.box10_other as string) ?? null,
    box11_acquisition: (r.box11_ymd as string) ?? null,
    account_number: (r.account_number as string) ?? null,
    borrower_name: str(r.borrower_name),
    borrower_name2: (r.borrower_name2 as string) || null,
    borrower_street: (r.borrower_street as string) || null,
    borrower_city: (r.borrower_city as string) || null,
    borrower_state: (r.borrower_state as string) || null,
    borrower_zip: (r.borrower_zip as string) || null,
    borrower_email: (r.borrower_email as string) || null,
    borrower_tin_last4: (r.borrower_tin_last4 as string) || null,
    lender: { ...EMPTY_LENDER, ...((r.lender as Partial<Lender>) ?? {}) },
    created_by: (r.created_by as string) ?? null,
    created_at: iso(r.created_at)!,
    approved_by: (r.approved_by as string) ?? null,
    approved_at: iso(r.approved_at),
    sent_by: (r.sent_by as string) ?? null,
    sent_at: iso(r.sent_at),
    sent_to: (r.sent_to as string) ?? null,
    mailed_at: iso(r.mailed_at),
    mailed_by: (r.mailed_by as string) ?? null,
    viewed_at: iso(r.viewed_at),
    downloaded_at: iso(r.downloaded_at),
    voided_at: iso(r.voided_at),
    voided_by: (r.voided_by as string) ?? null,
    void_reason: (r.void_reason as string) ?? null,
    access_expires_at: iso(r.access_expires_at),
    failed_attempts: num(r.failed_attempts),
    consent_at: iso(r.consent_at),
    consent_withdrawn_at: iso(r.consent_withdrawn_at),
  };
}

export async function getForm(id: number): Promise<TaxForm | null> {
  const rows = await sql.query(`${SELECT_FORM} WHERE t.id = $1`, [id]);
  return rows[0] ? toForm(rows[0]) : null;
}

export async function listForms(year: number): Promise<TaxForm[]> {
  const rows = await sql.query(`${SELECT_FORM} WHERE t.tax_year = $1 ORDER BY t.borrower_name, t.id`, [year]);
  return rows.map(toForm);
}

/* ── Candidates ──────────────────────────────────────────────── */

/** Every loan that received interest in the year, with whether it needs a 1098. */
export async function getCandidates(year: number): Promise<Candidate[]> {
  const rows = await sql`
    SELECT l.id AS loan_id, COALESCE(l.loan_number, '#' || l.id) AS loan_number,
           b.id AS borrower_id, TRIM(b.first_name || ' ' || b.last_name) AS borrower, b.borrower_type,
           COALESCE(SUM(p.interest_amount), 0)::float AS interest,
           f.id AS form_id, f.status AS form_status
    FROM payments p
    JOIN loans l     ON l.id = p.loan_id
    JOIN borrowers b ON b.id = l.borrower_id
    LEFT JOIN LATERAL (
      SELECT id, status FROM tax_forms t
      WHERE t.loan_id = l.id AND t.tax_year = ${year} AND t.form_type = '1098' AND t.status NOT IN ('void', 'superseded')
      LIMIT 1
    ) f ON TRUE
    WHERE p.payment_date >= MAKE_DATE(${year}::int, 1, 1) AND p.payment_date < MAKE_DATE(${year}::int + 1, 1, 1)
    GROUP BY l.id, b.id, f.id, f.status
    HAVING COALESCE(SUM(p.interest_amount), 0) > 0
    ORDER BY b.last_name, b.first_name, l.id
  `;
  return rows.map(r => {
    const type = r.borrower_type === 'company' ? 'company' : 'individual';
    const interest = num(r.interest);
    const eligible = type === 'individual' && interest >= TAX_THRESHOLD;
    const reason = type === 'company' ? 'Borrower is a company' : interest < TAX_THRESHOLD ? `Under $${TAX_THRESHOLD}` : '';
    return {
      loan_id: r.loan_id as number,
      loan_number: str(r.loan_number),
      borrower_id: r.borrower_id as number,
      borrower: str(r.borrower),
      borrower_type: type,
      interest,
      eligible,
      reason,
      form_id: (r.form_id as number) ?? null,
      form_status: (r.form_status as TaxFormStatus) ?? null,
    };
  });
}

export async function setBorrowerType(borrowerId: number, type: 'individual' | 'company'): Promise<void> {
  await sql`UPDATE borrowers SET borrower_type = ${type} WHERE id = ${borrowerId}`;
}

/* ── Compute and create ──────────────────────────────────────── */

type Computed = {
  loan_id: number; borrower_id: number;
  box1_interest: number; box2_principal: number; box3_origination: string | null;
  box7_same_address: boolean; box8_property: string | null; account_number: string;
  borrower_name: string; borrower_name2: string | null; borrower_street: string; borrower_city: string;
  borrower_state: string; borrower_zip: string; borrower_email: string; borrower_tin_last4: string | null;
};

/** Box values and borrower snapshot for one loan and tax year, from the ledger as it is now. */
export async function computeForm(year: number, loanId: number): Promise<Computed> {
  const [r] = await sql`
    SELECT l.id AS loan_id, COALESCE(l.loan_number, '#' || l.id) AS loan_number, l.loan_amount::float AS loan_amount,
           TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination,
           b.id AS borrower_id, b.first_name, b.last_name, b.coborrower_first_name, b.coborrower_last_name,
           b.address, b.city, b.state, b.zip, b.email, b.ssn,
           pr.address AS p_address, pr.city AS p_city, pr.state AS p_state, pr.zip AS p_zip,
           (SELECT COALESCE(SUM(interest_amount), 0)::float FROM payments
             WHERE loan_id = l.id AND payment_date >= MAKE_DATE(${year}::int, 1, 1)
               AND payment_date < MAKE_DATE(${year}::int + 1, 1, 1)) AS interest,
           (SELECT COALESCE(SUM(principal_amount), 0)::float FROM payments
             WHERE loan_id = l.id AND payment_date < MAKE_DATE(${year}::int, 1, 1)) AS principal_before
    FROM loans l
    JOIN borrowers b   ON b.id = l.borrower_id
    LEFT JOIN properties pr ON pr.id = l.property_id
    WHERE l.id = ${loanId}
  `;
  if (!r) throw new Error('Loan not found.');

  const origination = (r.origination as string) || null;
  // Box 2: principal outstanding on Jan 1, or the original principal if the loan began during the year.
  const originatedInYear = !!origination && origination >= `${year}-01-01`;
  const box2 = originatedInYear ? num(r.loan_amount) : Math.max(0, num(r.loan_amount) - num(r.principal_before));

  const street = str(r.address);
  const pStreet = str(r.p_address);
  const sameAddress = !!pStreet && normAddr(pStreet) === normAddr(street) && digits(r.p_zip).slice(0, 5) === digits(r.zip).slice(0, 5);
  const pCityLine = [str(r.p_city), [str(r.p_state), str(r.p_zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const property = sameAddress ? null : [pStreet, pCityLine].filter(Boolean).join(', ') || null;

  const ssn = digits(r.ssn);
  const coName = [str(r.coborrower_first_name), str(r.coborrower_last_name)].filter(Boolean).join(' ');

  return {
    loan_id: r.loan_id as number,
    borrower_id: r.borrower_id as number,
    box1_interest: Math.round(num(r.interest) * 100) / 100,
    box2_principal: Math.round(box2 * 100) / 100,
    box3_origination: origination,
    box7_same_address: sameAddress,
    box8_property: property,
    account_number: str(r.loan_number),
    borrower_name: [str(r.first_name), str(r.last_name)].filter(Boolean).join(' '),
    borrower_name2: coName || null,
    borrower_street: street,
    borrower_city: str(r.city),
    borrower_state: str(r.state),
    borrower_zip: str(r.zip),
    borrower_email: str(r.email),
    borrower_tin_last4: ssn.length >= 4 ? ssn.slice(-4) : null,
  };
}

function insertQuery(year: number, c: Computed, lender: Lender, by: string, corrected = false, correctsId: number | null = null) {
  return sql`
    INSERT INTO tax_forms (
      form_type, tax_year, loan_id, borrower_id, status, corrected, corrects_id,
      box1_interest, box2_principal, box3_origination, box7_same_address, box8_property, account_number,
      borrower_name, borrower_name2, borrower_street, borrower_city, borrower_state, borrower_zip,
      borrower_email, borrower_tin_last4, lender, created_by
    ) VALUES (
      '1098', ${year}, ${c.loan_id}, ${c.borrower_id}, 'draft', ${corrected}, ${correctsId},
      ${c.box1_interest}, ${c.box2_principal}, ${c.box3_origination}, ${c.box7_same_address}, ${c.box8_property}, ${c.account_number},
      ${c.borrower_name}, ${c.borrower_name2}, ${c.borrower_street}, ${c.borrower_city}, ${c.borrower_state}, ${c.borrower_zip},
      ${c.borrower_email}, ${c.borrower_tin_last4}, ${JSON.stringify(lender)}::jsonb, ${by}
    )
    ON CONFLICT (form_type, tax_year, loan_id) WHERE status NOT IN ('void', 'superseded') DO NOTHING
    RETURNING id
  `;
}

/** Create draft forms. With no loanIds, every eligible loan without a form; otherwise exactly those loans. */
export async function generateDrafts(year: number, by: string, loanIds?: number[]): Promise<{ created: number[]; skipped: number }> {
  const candidates = await getCandidates(year);
  const targets = candidates.filter(c => !c.form_id && (loanIds ? loanIds.includes(c.loan_id) : c.eligible));
  const lender = await getLender();
  const created: number[] = [];
  for (const t of targets) {
    const c = await computeForm(year, t.loan_id);
    const [row] = await insertQuery(year, c, lender, by);
    if (row) created.push(row.id as number);
  }
  return { created, skipped: targets.length - created.length };
}

/** Re-read the ledger, borrower and lender details into a draft. */
export async function recalculateDraft(id: number): Promise<boolean> {
  const f = await getForm(id);
  if (!f || f.status !== 'draft') return false;
  const c = await computeForm(f.tax_year, f.loan_id);
  const lender = await getLender();
  const rows = await sql`
    UPDATE tax_forms SET
      box1_interest = ${c.box1_interest}, box2_principal = ${c.box2_principal}, box3_origination = ${c.box3_origination},
      box7_same_address = ${c.box7_same_address}, box8_property = ${c.box8_property}, account_number = ${c.account_number},
      borrower_name = ${c.borrower_name}, borrower_name2 = ${c.borrower_name2}, borrower_street = ${c.borrower_street},
      borrower_city = ${c.borrower_city}, borrower_state = ${c.borrower_state}, borrower_zip = ${c.borrower_zip},
      borrower_email = ${c.borrower_email}, borrower_tin_last4 = ${c.borrower_tin_last4}, lender = ${JSON.stringify(lender)}::jsonb
    WHERE id = ${id} AND status = 'draft'
    RETURNING id
  `;
  return rows.length > 0;
}

export async function updateDraftBoxes(id: number, b: BoxEdits): Promise<boolean> {
  const rows = await sql`
    UPDATE tax_forms SET
      box1_interest = ${b.box1_interest}, box2_principal = ${b.box2_principal}, box3_origination = ${b.box3_origination},
      box4_refund = ${b.box4_refund}, box5_mip = ${b.box5_mip}, box6_points = ${b.box6_points},
      box7_same_address = ${b.box7_same_address}, box8_property = ${b.box8_property},
      box9_properties = ${b.box9_properties}, box10_other = ${b.box10_other}, box11_acquisition = ${b.box11_acquisition}
    WHERE id = ${id} AND status = 'draft'
    RETURNING id
  `;
  return rows.length > 0;
}

export async function approveForm(id: number, by: string): Promise<{ ok: boolean; error?: string }> {
  const f = await getForm(id);
  if (!f) return { ok: false, error: 'Form not found.' };
  if (f.status !== 'draft') return { ok: false, error: 'Only drafts can be approved.' };
  const { blocking } = reviewChecks(f);
  if (blocking.length) return { ok: false, error: blocking.join(' ') };
  const rows = await sql`
    UPDATE tax_forms SET status = 'approved', approved_by = ${by}, approved_at = NOW()
    WHERE id = ${id} AND status = 'draft' RETURNING id
  `;
  return rows.length ? { ok: true } : { ok: false, error: 'The form changed. Reload and try again.' };
}

export async function reopenForm(id: number): Promise<boolean> {
  const rows = await sql`
    UPDATE tax_forms SET status = 'draft', approved_by = NULL, approved_at = NULL
    WHERE id = ${id} AND status = 'approved' RETURNING id
  `;
  return rows.length > 0;
}

/** New secure link for the borrower; replaces any previous one. Valid until Oct 31 of the following year. */
export async function issueAccessLink(id: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await sql`
    UPDATE tax_forms SET access_token_hash = ${hash},
      access_expires_at = MAKE_TIMESTAMPTZ(tax_year + 1, 10, 31, 23, 59, 59, 'UTC'), failed_attempts = 0
    WHERE id = ${id}
  `;
  return token;
}

export async function markSent(id: number, by: string, to: string): Promise<void> {
  await sql`
    UPDATE tax_forms SET status = 'sent', sent_by = ${by}, sent_at = NOW(), sent_to = ${to}
    WHERE id = ${id} AND status IN ('approved', 'sent')
  `;
}

export async function markMailed(id: number, by: string): Promise<boolean> {
  const rows = await sql`
    UPDATE tax_forms SET status = 'sent', mailed_at = NOW(), mailed_by = ${by}
    WHERE id = ${id} AND status IN ('approved', 'sent') RETURNING id
  `;
  return rows.length > 0;
}

export async function voidForm(id: number, by: string, reason: string): Promise<boolean> {
  const rows = await sql`
    UPDATE tax_forms SET status = 'void', voided_at = NOW(), voided_by = ${by}, void_reason = ${reason},
      access_token_hash = NULL
    WHERE id = ${id} AND status IN ('draft', 'approved', 'sent') RETURNING id
  `;
  return rows.length > 0;
}

/** Replace a sent form with a CORRECTED draft built from the current ledger. */
export async function createCorrection(id: number, by: string): Promise<{ ok: boolean; id?: number; error?: string }> {
  const f = await getForm(id);
  if (!f) return { ok: false, error: 'Form not found.' };
  if (f.status !== 'sent') return { ok: false, error: 'Only a sent form can be corrected. Edit or reopen it instead.' };
  const c = await computeForm(f.tax_year, f.loan_id);
  const lender = await getLender();
  const results = await sql.transaction([
    sql`UPDATE tax_forms SET status = 'superseded', access_token_hash = NULL WHERE id = ${id} AND status = 'sent'`,
    insertQuery(f.tax_year, c, lender, by, true, id),
  ]);
  const inserted = results[1] as Record<string, unknown>[];
  return inserted[0] ? { ok: true, id: inserted[0].id as number } : { ok: false, error: 'Could not create the corrected form.' };
}

/* ── Borrower access (secure link) ───────────────────────────── */

export type AccessForm = TaxForm & { verify_with: 'ssn' | 'zip'; expected: string; locked: boolean; expired: boolean };

export async function findByToken(token: string): Promise<AccessForm | null> {
  if (!token || token.length > 100) return null;
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const rows = await sql.query(
    `SELECT x.*, pr.zip AS p_zip FROM (${SELECT_FORM} WHERE t.access_token_hash = $1) x
     JOIN loans l ON l.id = x.loan_id LEFT JOIN properties pr ON pr.id = l.property_id`,
    [hash],
  );
  const r = rows[0];
  if (!r) return null;
  const f = toForm(r);
  const verifyWith = f.borrower_tin_last4 ? 'ssn' : 'zip';
  const expected = verifyWith === 'ssn' ? f.borrower_tin_last4! : digits(r.p_zip).slice(0, 5);
  return {
    ...f,
    verify_with: verifyWith,
    expected,
    locked: f.failed_attempts >= LOCK_AFTER,
    expired: !!f.access_expires_at && new Date(f.access_expires_at) < new Date(),
  };
}

/** Check the borrower's verification code; counts failures and locks the link after 5. */
export async function checkCode(f: AccessForm, code: string): Promise<'ok' | 'wrong' | 'locked'> {
  if (f.locked) return 'locked';
  const given = digits(code);
  const ok = !!f.expected && given.length === f.expected.length &&
    crypto.timingSafeEqual(Buffer.from(given), Buffer.from(f.expected));
  if (ok) {
    await sql`UPDATE tax_forms SET failed_attempts = 0, viewed_at = COALESCE(viewed_at, NOW()) WHERE id = ${f.id}`;
    return 'ok';
  }
  const [r] = await sql`UPDATE tax_forms SET failed_attempts = failed_attempts + 1 WHERE id = ${f.id} RETURNING failed_attempts`;
  return num(r?.failed_attempts) >= LOCK_AFTER ? 'locked' : 'wrong';
}

export async function recordConsent(borrowerId: number, ip: string): Promise<void> {
  await sql`
    UPDATE borrowers SET edelivery_consent_at = NOW(), edelivery_consent_ip = ${ip}, edelivery_withdrawn_at = NULL
    WHERE id = ${borrowerId}
  `;
}

export async function withdrawConsent(borrowerId: number): Promise<void> {
  await sql`UPDATE borrowers SET edelivery_withdrawn_at = NOW() WHERE id = ${borrowerId}`;
}

export async function markDownloaded(id: number): Promise<void> {
  await sql`UPDATE tax_forms SET downloaded_at = COALESCE(downloaded_at, NOW()) WHERE id = ${id}`;
}

/** Short-lived signed cookie value proving the borrower verified for this form. */
function secret(): string {
  const s = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET is not set');
  return s;
}

/** One cookie per form, scoped to /tax-documents. */
export const accessCookieName = (formId: number) => `pl_taxdoc_${formId}`;
export const ACCESS_TTL_SECONDS = 30 * 60;

export function signAccess(formId: number): string {
  const exp = Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS;
  const body = `${formId}.${exp}`;
  const mac = crypto.createHmac('sha256', secret()).update(`taxdoc:${body}`).digest('base64url');
  return `${body}.${mac}`;
}

export function verifyAccess(value: string | undefined, formId: number): boolean {
  if (!value) return false;
  const [id, exp, mac] = value.split('.');
  if (!id || !exp || !mac || parseInt(id) !== formId || parseInt(exp) < Date.now() / 1000) return false;
  const expected = crypto.createHmac('sha256', secret()).update(`taxdoc:${id}.${exp}`).digest('base64url');
  return mac.length === expected.length && crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected));
}

/* ── IRS export (for upload to IRIS or handing to your accountant) ── */

function csvCell(v: string | number | boolean | null): string {
  if (v == null) return '';
  if (typeof v === 'number') return v.toFixed(2);
  if (typeof v === 'boolean') return v ? 'X' : '';
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Approved and sent forms with full borrower TINs. Treat the file as highly sensitive. */
export async function irsExportCsv(year: number): Promise<{ csv: string; count: number }> {
  const rows = await sql.query(
    `${SELECT_FORM.replace('SELECT t.*,', 'SELECT t.*, b.ssn AS full_ssn,')}
     WHERE t.tax_year = $1 AND t.status IN ('approved', 'sent') ORDER BY t.borrower_name, t.id`,
    [year],
  );
  const header = [
    'Tax year', 'Corrected', 'Account number',
    'Lender name', 'Lender street', 'Lender city', 'Lender state', 'Lender ZIP', 'Lender phone', 'Lender TIN',
    'Borrower TIN', 'Borrower TIN type', 'Borrower name', 'Borrower name line 2',
    'Borrower street', 'Borrower city', 'Borrower state', 'Borrower ZIP',
    'Box 1 Mortgage interest', 'Box 2 Outstanding principal', 'Box 3 Origination date', 'Box 4 Refund of overpaid interest',
    'Box 5 Mortgage insurance premiums', 'Box 6 Points', 'Box 7 Same address', 'Box 8 Property address',
    'Box 9 Number of properties', 'Box 10 Other', 'Box 11 Acquisition date', 'Status',
  ];
  const lines = [header.map(h => csvCell(h)).join(',')];
  for (const r of rows) {
    const f = toForm(r);
    const l = f.lender;
    lines.push([
      String(f.tax_year), f.corrected, f.account_number,
      l.name, l.street, l.city, l.state, l.zip, l.phone, formatTin(l.tin, 'ein'),
      formatTin(str(r.full_ssn), 'ssn'), 'SSN', f.borrower_name, f.borrower_name2,
      f.borrower_street, f.borrower_city, f.borrower_state, f.borrower_zip,
      f.box1_interest, f.box2_principal, f.box3_origination, f.box4_refund,
      f.box5_mip, f.box6_points, f.box7_same_address, f.box8_property,
      f.box9_properties == null ? null : String(f.box9_properties), f.box10_other, f.box11_acquisition, f.status,
    ].map(csvCell).join(','));
  }
  return { csv: lines.join('\r\n') + '\r\n', count: rows.length };
}
