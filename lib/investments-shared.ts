/* Investment tracker types, labels and metrics. Safe to import from client components. */

export const ROUNDS = ['pre_seed', 'seed', 'series_a', 'series_b', 'series_c', 'series_d_plus', 'bridge', 'growth', 'other'] as const;
export type Round = typeof ROUNDS[number];
export const ROUND_LABELS: Record<Round, string> = {
  pre_seed: 'Pre-seed', seed: 'Seed', series_a: 'Series A', series_b: 'Series B', series_c: 'Series C',
  series_d_plus: 'Series D+', bridge: 'Bridge', growth: 'Growth', other: 'Other',
};

export const INSTRUMENTS = ['equity', 'safe', 'convertible_note', 'warrant', 'other'] as const;
export type Instrument = typeof INSTRUMENTS[number];
export const INSTRUMENT_LABELS: Record<Instrument, string> = {
  equity: 'Priced equity', safe: 'SAFE', convertible_note: 'Convertible note', warrant: 'Warrant', other: 'Other',
};

export const COMPANY_STATUSES = ['active', 'exited', 'written_off'] as const;
export type CompanyStatus = typeof COMPANY_STATUSES[number];
export const COMPANY_STATUS_LABELS: Record<CompanyStatus, string> = { active: 'Active', exited: 'Exited', written_off: 'Written off' };

export const ROUND_STATUSES = ['active', 'converted', 'exited', 'written_off'] as const;
export type RoundStatus = typeof ROUND_STATUSES[number];
export const ROUND_STATUS_LABELS: Record<RoundStatus, string> = {
  active: 'Held', converted: 'Converted', exited: 'Exited', written_off: 'Written off',
};

export const MARK_METHODS = ['last_round', 'valuation_409a', 'manual', 'written_down', 'written_off'] as const;
export type MarkMethod = typeof MARK_METHODS[number];
export const MARK_METHOD_LABELS: Record<MarkMethod, string> = {
  last_round: 'Last round price', valuation_409a: '409A / third-party valuation', manual: 'Manual estimate',
  written_down: 'Written down', written_off: 'Written off',
};

export const DIST_KINDS = ['exit', 'partial_sale', 'dividend', 'other'] as const;
export type DistKind = typeof DIST_KINDS[number];
export const DIST_KIND_LABELS: Record<DistKind, string> = {
  exit: 'Exit proceeds', partial_sale: 'Partial / secondary sale', dividend: 'Dividend', other: 'Other',
};

export type Company = {
  id: number;
  name: string;
  legal_name: string | null;
  sector: string | null;
  website: string | null;
  location: string | null;
  description: string | null;
  founders: string | null;
  contact_name: string | null;
  contact_email: string | null;
  status: CompanyStatus;
  notes: string | null;
  created_at: string;
};

export type InvestmentRound = {
  id: number;
  company_id: number;
  round: Round;
  instrument: Instrument;
  investment_date: string;
  amount: number;
  investing_entity: string | null;
  pre_money: number | null;
  post_money: number | null;
  shares: number | null;
  price_per_share: number | null;
  ownership_pct: number | null;
  valuation_cap: number | null;
  discount_pct: number | null;
  note_rate: number | null;
  note_maturity: string | null;
  round_size: number | null;
  lead_investor: string | null;
  status: RoundStatus;
  notes: string | null;
};

export type Mark = { id: number; company_id: number; mark_date: string; value: number; method: MarkMethod; note: string | null; created_by: string | null };
export type Distribution = { id: number; company_id: number; dist_date: string; amount: number; kind: DistKind; note: string | null; created_by: string | null };

/** One company with its totals, for the portfolio list. */
export type CompanySummary = Company & {
  invested: number;
  realized: number;
  current_value: number;
  /** true when current_value comes from a mark, false when it defaults to cost */
  marked: boolean;
  mark_date: string | null;
  first_date: string | null;
  last_date: string | null;
  latest_round: Round | null;
  rounds: number;
  ownership_pct: number | null;
};

export const totalValue = (c: Pick<CompanySummary, 'current_value' | 'realized'>) => c.current_value + c.realized;
export const moic = (c: Pick<CompanySummary, 'current_value' | 'realized' | 'invested'>) =>
  c.invested > 0 ? totalValue(c) / c.invested : null;

/** Current value when nothing has been marked: cost while active, zero once exited or written off. */
export function defaultValue(status: CompanyStatus, invested: number): number {
  return status === 'active' ? invested : 0;
}

export const fmtMoic = (m: number | null) => (m == null ? '—' : `${m.toFixed(2)}x`);
