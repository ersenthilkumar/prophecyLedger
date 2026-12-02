-- Investment tracker: companies we've invested in, each round (seed, Series A…), valuation
-- marks over time, and distributions (exits, partial sales, dividends).
-- Run once in the Neon SQL Editor on the production database. Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS inv_companies (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  legal_name    TEXT,
  sector        TEXT,
  website       TEXT,
  location      TEXT,
  description   TEXT,
  founders      TEXT,
  contact_name  TEXT,
  contact_email TEXT,
  status        TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'exited', 'written_off')),
  notes         TEXT,
  created_by    TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS inv_rounds (
  id               SERIAL PRIMARY KEY,
  company_id       INTEGER NOT NULL REFERENCES inv_companies(id) ON DELETE CASCADE,
  round            TEXT NOT NULL
                   CHECK (round IN ('pre_seed', 'seed', 'series_a', 'series_b', 'series_c', 'series_d_plus', 'bridge', 'growth', 'other')),
  instrument       TEXT NOT NULL DEFAULT 'equity'
                   CHECK (instrument IN ('equity', 'safe', 'convertible_note', 'warrant', 'other')),
  investment_date  DATE NOT NULL,
  amount           NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  investing_entity TEXT,                -- which fund / LLC made the investment
  -- Priced equity
  pre_money        NUMERIC(16,2),
  post_money       NUMERIC(16,2),
  shares           NUMERIC(18,4),
  price_per_share  NUMERIC(16,6),
  ownership_pct    NUMERIC(7,4),
  -- SAFE / convertible note
  valuation_cap    NUMERIC(16,2),
  discount_pct     NUMERIC(6,3),
  note_rate        NUMERIC(6,3),
  note_maturity    DATE,
  -- Round context
  round_size       NUMERIC(16,2),
  lead_investor    TEXT,
  status           TEXT NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'converted', 'exited', 'written_off')),
  notes            TEXT,
  created_by       TEXT,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_rounds_company_idx ON inv_rounds (company_id, investment_date);

-- Fair value of all our holdings in a company as of a date. The latest mark is the current value.
CREATE TABLE IF NOT EXISTS inv_marks (
  id          SERIAL PRIMARY KEY,
  company_id  INTEGER NOT NULL REFERENCES inv_companies(id) ON DELETE CASCADE,
  mark_date   DATE NOT NULL,
  value       NUMERIC(16,2) NOT NULL CHECK (value >= 0),
  method      TEXT NOT NULL DEFAULT 'manual'
              CHECK (method IN ('last_round', 'valuation_409a', 'manual', 'written_down', 'written_off')),
  note        TEXT,
  created_by  TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_marks_company_idx ON inv_marks (company_id, mark_date DESC, id DESC);

-- Cash returned to us: exit proceeds, partial (secondary) sales, dividends.
CREATE TABLE IF NOT EXISTS inv_distributions (
  id          SERIAL PRIMARY KEY,
  company_id  INTEGER NOT NULL REFERENCES inv_companies(id) ON DELETE CASCADE,
  dist_date   DATE NOT NULL,
  amount      NUMERIC(16,2) NOT NULL CHECK (amount >= 0),
  kind        TEXT NOT NULL DEFAULT 'exit'
              CHECK (kind IN ('exit', 'partial_sale', 'dividend', 'other')),
  note        TEXT,
  created_by  TEXT,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_distributions_company_idx ON inv_distributions (company_id, dist_date);

COMMIT;
