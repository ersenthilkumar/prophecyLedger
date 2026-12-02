/* Investment tracker data access. NOT a 'use server' module — server actions in
 * app/actions/investments.ts check permissions and call these. */

import { sql } from './db';
import {
  defaultValue, type Company, type CompanyStatus, type CompanySummary, type Distribution, type InvestmentRound,
  type Mark, type Round,
} from './investments-shared';

export * from './investments-shared';

const num = (v: unknown) => Number(v ?? 0) || 0;
const optNum = (v: unknown) => (v == null || v === '' ? null : Number(v));
const iso = (v: unknown) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v));

function toCompany(r: Record<string, unknown>): Company {
  return {
    id: r.id as number,
    name: String(r.name ?? ''),
    legal_name: (r.legal_name as string) || null,
    sector: (r.sector as string) || null,
    website: (r.website as string) || null,
    location: (r.location as string) || null,
    description: (r.description as string) || null,
    founders: (r.founders as string) || null,
    contact_name: (r.contact_name as string) || null,
    contact_email: (r.contact_email as string) || null,
    status: r.status as CompanyStatus,
    notes: (r.notes as string) || null,
    created_at: iso(r.created_at),
  };
}

/** Every company with invested, realized and current value. */
export async function listCompanies(): Promise<CompanySummary[]> {
  const rows = await sql`
    SELECT c.*,
           COALESCE(r.invested, 0)::float AS invested, r.rounds, r.first_date, r.last_date, r.latest_round, r.ownership_pct,
           COALESCE(d.realized, 0)::float AS realized,
           m.value::float AS mark_value, TO_CHAR(m.mark_date, 'YYYY-MM-DD') AS mark_date
    FROM inv_companies c
    LEFT JOIN LATERAL (
      SELECT SUM(amount) AS invested, COUNT(*)::int AS rounds,
             TO_CHAR(MIN(investment_date), 'YYYY-MM-DD') AS first_date,
             TO_CHAR(MAX(investment_date), 'YYYY-MM-DD') AS last_date,
             (ARRAY_AGG(round ORDER BY investment_date DESC, id DESC))[1] AS latest_round,
             (ARRAY_AGG(ownership_pct ORDER BY investment_date DESC, id DESC) FILTER (WHERE ownership_pct IS NOT NULL))[1]::float AS ownership_pct
      FROM inv_rounds WHERE company_id = c.id
    ) r ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(amount) AS realized FROM inv_distributions WHERE company_id = c.id) d ON TRUE
    LEFT JOIN LATERAL (
      SELECT value, mark_date FROM inv_marks WHERE company_id = c.id ORDER BY mark_date DESC, id DESC LIMIT 1
    ) m ON TRUE
    ORDER BY c.name
  `;
  return rows.map(r => {
    const c = toCompany(r);
    const invested = num(r.invested);
    const marked = r.mark_value != null;
    return {
      ...c,
      invested,
      realized: num(r.realized),
      current_value: marked ? num(r.mark_value) : defaultValue(c.status, invested),
      marked,
      mark_date: (r.mark_date as string) || null,
      first_date: (r.first_date as string) || null,
      last_date: (r.last_date as string) || null,
      latest_round: (r.latest_round as Round) || null,
      rounds: num(r.rounds),
      ownership_pct: optNum(r.ownership_pct),
    };
  });
}

export async function getCompanySummary(id: number): Promise<CompanySummary | null> {
  return (await listCompanies()).find(c => c.id === id) ?? null;
}

export async function getCompany(id: number): Promise<Company | null> {
  const [r] = await sql`SELECT * FROM inv_companies WHERE id = ${id}`;
  return r ? toCompany(r) : null;
}

export async function getRounds(companyId: number): Promise<InvestmentRound[]> {
  const rows = await sql`
    SELECT id, company_id, round, instrument, TO_CHAR(investment_date, 'YYYY-MM-DD') AS investment_date,
           amount::float AS amount, investing_entity,
           pre_money::float AS pre_money, post_money::float AS post_money, shares::float AS shares,
           price_per_share::float AS price_per_share, ownership_pct::float AS ownership_pct,
           valuation_cap::float AS valuation_cap, discount_pct::float AS discount_pct, note_rate::float AS note_rate,
           TO_CHAR(note_maturity, 'YYYY-MM-DD') AS note_maturity, round_size::float AS round_size,
           lead_investor, status, notes
    FROM inv_rounds WHERE company_id = ${companyId}
    ORDER BY investment_date, id
  `;
  return rows as InvestmentRound[];
}

export async function getRound(id: number): Promise<InvestmentRound | null> {
  const [r] = await sql`SELECT company_id FROM inv_rounds WHERE id = ${id}`;
  if (!r) return null;
  return (await getRounds(r.company_id as number)).find(x => x.id === id) ?? null;
}

export async function getMarks(companyId: number): Promise<Mark[]> {
  const rows = await sql`
    SELECT id, company_id, TO_CHAR(mark_date, 'YYYY-MM-DD') AS mark_date, value::float AS value, method, note, created_by
    FROM inv_marks WHERE company_id = ${companyId} ORDER BY mark_date DESC, id DESC
  `;
  return rows as Mark[];
}

export async function getDistributions(companyId: number): Promise<Distribution[]> {
  const rows = await sql`
    SELECT id, company_id, TO_CHAR(dist_date, 'YYYY-MM-DD') AS dist_date, amount::float AS amount, kind, note, created_by
    FROM inv_distributions WHERE company_id = ${companyId} ORDER BY dist_date DESC, id DESC
  `;
  return rows as Distribution[];
}

/* ── Writes ─────────────────────────────────────────────────── */

export type Fields = Record<string, string>;
const s = (f: Fields, k: string) => (f[k] ?? '').trim();
const opt = (f: Fields, k: string) => s(f, k) || null;
const optN = (f: Fields, k: string) => { const v = s(f, k).replace(/[$,%\s]/g, ''); return v === '' || isNaN(Number(v)) ? null : Number(v); };
const optDate = (f: Fields, k: string) => { const v = s(f, k); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };

export const COMPANY_LABELS: Record<string, string> = {
  name: 'Name', legal_name: 'Legal name', sector: 'Sector', website: 'Website', location: 'Location',
  description: 'Description', founders: 'Founders', contact_name: 'Contact', contact_email: 'Contact email',
  status: 'Status', notes: 'Notes',
};

export const ROUND_FIELD_LABELS: Record<string, string> = {
  round: 'Round', instrument: 'Instrument', investment_date: 'Date', amount: 'Amount invested',
  investing_entity: 'Investing entity', pre_money: 'Pre-money valuation', post_money: 'Post-money valuation',
  shares: 'Shares', price_per_share: 'Price per share', ownership_pct: 'Ownership %', valuation_cap: 'Valuation cap',
  discount_pct: 'Discount %', note_rate: 'Note interest %', note_maturity: 'Note maturity', round_size: 'Round size',
  lead_investor: 'Lead investor', status: 'Status', notes: 'Notes',
};

export function companyValues(f: Fields) {
  const status = s(f, 'status');
  return {
    name: s(f, 'name'),
    legal_name: opt(f, 'legal_name'),
    sector: opt(f, 'sector'),
    website: (() => { const w = opt(f, 'website'); return w && !/^https?:\/\//i.test(w) ? `https://${w}` : w; })(),
    location: opt(f, 'location'),
    description: opt(f, 'description'),
    founders: opt(f, 'founders'),
    contact_name: opt(f, 'contact_name'),
    contact_email: opt(f, 'contact_email'),
    status: (['active', 'exited', 'written_off'].includes(status) ? status : 'active') as CompanyStatus,
    notes: opt(f, 'notes'),
  };
}

export async function insertCompany(f: Fields, by: string): Promise<number> {
  const v = companyValues(f);
  const [r] = await sql`
    INSERT INTO inv_companies (name, legal_name, sector, website, location, description, founders, contact_name, contact_email, status, notes, created_by)
    VALUES (${v.name}, ${v.legal_name}, ${v.sector}, ${v.website}, ${v.location}, ${v.description}, ${v.founders},
            ${v.contact_name}, ${v.contact_email}, ${v.status}, ${v.notes}, ${by})
    RETURNING id
  `;
  return r.id as number;
}

export async function updateCompany(id: number, f: Fields): Promise<void> {
  const v = companyValues(f);
  await sql`
    UPDATE inv_companies SET name = ${v.name}, legal_name = ${v.legal_name}, sector = ${v.sector}, website = ${v.website},
      location = ${v.location}, description = ${v.description}, founders = ${v.founders}, contact_name = ${v.contact_name},
      contact_email = ${v.contact_email}, status = ${v.status}, notes = ${v.notes}
    WHERE id = ${id}
  `;
}

export async function deleteCompany(id: number): Promise<void> {
  await sql`DELETE FROM inv_companies WHERE id = ${id}`;
}

export function roundValues(f: Fields) {
  const instrument = s(f, 'instrument') || 'equity';
  const priced = instrument === 'equity' || instrument === 'warrant' || instrument === 'other';
  const convertible = instrument === 'safe' || instrument === 'convertible_note';
  let pre = priced ? optN(f, 'pre_money') : null;
  let post = priced ? optN(f, 'post_money') : null;
  const amount = optN(f, 'amount') ?? 0;
  const roundSize = optN(f, 'round_size');
  // Fill the other valuation if only one was given and the round size is known.
  if (priced && roundSize != null) {
    if (pre != null && post == null) post = pre + roundSize;
    else if (post != null && pre == null) pre = post - roundSize;
  }
  let ownership = priced ? optN(f, 'ownership_pct') : null;
  if (priced && ownership == null && post && amount) ownership = Math.round((amount / post) * 100 * 10000) / 10000;
  return {
    round: s(f, 'round'),
    instrument,
    investment_date: optDate(f, 'investment_date'),
    amount,
    investing_entity: opt(f, 'investing_entity'),
    pre_money: pre,
    post_money: post,
    shares: priced ? optN(f, 'shares') : null,
    price_per_share: priced ? optN(f, 'price_per_share') : null,
    ownership_pct: ownership,
    valuation_cap: convertible ? optN(f, 'valuation_cap') : null,
    discount_pct: convertible ? optN(f, 'discount_pct') : null,
    note_rate: instrument === 'convertible_note' ? optN(f, 'note_rate') : null,
    note_maturity: instrument === 'convertible_note' ? optDate(f, 'note_maturity') : null,
    round_size: roundSize,
    lead_investor: opt(f, 'lead_investor'),
    status: s(f, 'status') || 'active',
    notes: opt(f, 'notes'),
  };
}

export async function insertRound(companyId: number, f: Fields, by: string): Promise<number> {
  const v = roundValues(f);
  const [r] = await sql`
    INSERT INTO inv_rounds (company_id, round, instrument, investment_date, amount, investing_entity, pre_money, post_money,
      shares, price_per_share, ownership_pct, valuation_cap, discount_pct, note_rate, note_maturity, round_size,
      lead_investor, status, notes, created_by)
    VALUES (${companyId}, ${v.round}, ${v.instrument}, ${v.investment_date}, ${v.amount}, ${v.investing_entity}, ${v.pre_money},
      ${v.post_money}, ${v.shares}, ${v.price_per_share}, ${v.ownership_pct}, ${v.valuation_cap}, ${v.discount_pct},
      ${v.note_rate}, ${v.note_maturity}, ${v.round_size}, ${v.lead_investor}, ${v.status}, ${v.notes}, ${by})
    RETURNING id
  `;
  return r.id as number;
}

export async function updateRound(id: number, f: Fields): Promise<void> {
  const v = roundValues(f);
  await sql`
    UPDATE inv_rounds SET round = ${v.round}, instrument = ${v.instrument}, investment_date = ${v.investment_date},
      amount = ${v.amount}, investing_entity = ${v.investing_entity}, pre_money = ${v.pre_money}, post_money = ${v.post_money},
      shares = ${v.shares}, price_per_share = ${v.price_per_share}, ownership_pct = ${v.ownership_pct},
      valuation_cap = ${v.valuation_cap}, discount_pct = ${v.discount_pct}, note_rate = ${v.note_rate},
      note_maturity = ${v.note_maturity}, round_size = ${v.round_size}, lead_investor = ${v.lead_investor},
      status = ${v.status}, notes = ${v.notes}
    WHERE id = ${id}
  `;
}

export async function deleteRound(id: number): Promise<void> {
  await sql`DELETE FROM inv_rounds WHERE id = ${id}`;
}

export async function insertMark(companyId: number, f: Fields, by: string): Promise<number> {
  const [r] = await sql`
    INSERT INTO inv_marks (company_id, mark_date, value, method, note, created_by)
    VALUES (${companyId}, ${optDate(f, 'mark_date')}, ${optN(f, 'value') ?? 0}, ${s(f, 'method') || 'manual'}, ${opt(f, 'note')}, ${by})
    RETURNING id
  `;
  return r.id as number;
}

export async function deleteMark(id: number): Promise<Mark | null> {
  const [r] = await sql`
    DELETE FROM inv_marks WHERE id = ${id}
    RETURNING id, company_id, TO_CHAR(mark_date, 'YYYY-MM-DD') AS mark_date, value::float AS value, method, note, created_by
  `;
  return (r as Mark) ?? null;
}

export async function insertDistribution(companyId: number, f: Fields, by: string): Promise<number> {
  const [r] = await sql`
    INSERT INTO inv_distributions (company_id, dist_date, amount, kind, note, created_by)
    VALUES (${companyId}, ${optDate(f, 'dist_date')}, ${optN(f, 'amount') ?? 0}, ${s(f, 'kind') || 'exit'}, ${opt(f, 'note')}, ${by})
    RETURNING id
  `;
  return r.id as number;
}

export async function deleteDistribution(id: number): Promise<Distribution | null> {
  const [r] = await sql`
    DELETE FROM inv_distributions WHERE id = ${id}
    RETURNING id, company_id, TO_CHAR(dist_date, 'YYYY-MM-DD') AS dist_date, amount::float AS amount, kind, note, created_by
  `;
  return (r as Distribution) ?? null;
}

/** Amount invested per round type across the whole portfolio. */
export async function getRoundBreakdown(): Promise<{ round: Round; invested: number; companies: number; checks: number }[]> {
  const rows = await sql`
    SELECT round, SUM(amount)::float AS invested, COUNT(DISTINCT company_id)::int AS companies, COUNT(*)::int AS checks
    FROM inv_rounds GROUP BY round
  `;
  return rows.map(r => ({ round: r.round as Round, invested: num(r.invested), companies: num(r.companies), checks: num(r.checks) }));
}
