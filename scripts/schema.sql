-- Run this once in the Neon SQL Editor to create the schema

CREATE TABLE IF NOT EXISTS borrowers (
  id         SERIAL PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name  TEXT NOT NULL,
  email      TEXT,
  phone      TEXT,
  address    TEXT,
  city       TEXT,
  state      TEXT,
  zip        TEXT,
  dob        TEXT,
  ssn                   TEXT,
  coborrower_first_name TEXT,
  coborrower_last_name  TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS properties (
  id              SERIAL PRIMARY KEY,
  address         TEXT NOT NULL,
  city            TEXT,
  state           TEXT,
  zip             TEXT,
  property_type   TEXT DEFAULT 'single_family',
  estimated_value NUMERIC(14,2) DEFAULT 0,
  year_built      INTEGER,
  square_footage  INTEGER
);

CREATE TABLE IF NOT EXISTS payments (
  id               SERIAL PRIMARY KEY,
  loan_id          INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  payment_date     DATE NOT NULL,
  amount_paid      NUMERIC(14,2) NOT NULL,
  principal_amount NUMERIC(14,2) DEFAULT 0,
  interest_amount  NUMERIC(14,2) DEFAULT 0,
  late_fee         NUMERIC(14,2) DEFAULT 0,
  interest_month   DATE,  -- first day of the month the interest covers
  notes            TEXT,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loans (
  id               SERIAL PRIMARY KEY,
  loan_number      TEXT UNIQUE,
  borrower_id      INTEGER NOT NULL REFERENCES borrowers(id),
  property_id      INTEGER NOT NULL REFERENCES properties(id),
  loan_amount      NUMERIC(14,2) NOT NULL,
  wired_amount     NUMERIC(14,2) DEFAULT 0,
  interest_rate    NUMERIC(6,3) NOT NULL,
  loan_term        INTEGER NOT NULL,
  origination_date DATE,
  maturity_date    DATE,
  loan_type        TEXT DEFAULT 'hard_money',
  status           TEXT DEFAULT 'application',
  notes            TEXT,
  created_at       TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'viewer'
                CHECK (role IN ('admin', 'credit_officer', 'servicer', 'accountant', 'viewer')),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  invited_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used       BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Plaid table kept commented (no longer used; bank statement upload replaces it):
-- CREATE TABLE IF NOT EXISTS plaid_items (
--   id               SERIAL PRIMARY KEY,
--   item_id          TEXT UNIQUE NOT NULL,
--   access_token     TEXT NOT NULL,
--   institution_name TEXT,
--   cursor           TEXT,
--   last_synced_at   TIMESTAMPTZ,
--   created_at       TIMESTAMPTZ DEFAULT NOW()
-- );

CREATE TABLE IF NOT EXISTS suggested_payments (
  id                   SERIAL PRIMARY KEY,
  bank_transaction_id  TEXT UNIQUE NOT NULL,
  amount               NUMERIC(14,2) NOT NULL,
  transaction_date     DATE NOT NULL,
  memo                 TEXT,
  loan_id              INTEGER REFERENCES loans(id) ON DELETE SET NULL,
  confidence           TEXT NOT NULL DEFAULT 'none',
  status               TEXT NOT NULL DEFAULT 'pending',
  payment_id           INTEGER REFERENCES payments(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS statement_uploads (
  id              SERIAL PRIMARY KEY,
  filename        TEXT NOT NULL,
  file_hash       TEXT UNIQUE NOT NULL,
  txn_count       INTEGER NOT NULL,
  imported_count  INTEGER NOT NULL,
  matched_count   INTEGER NOT NULL,
  uploaded_at     TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rent_units (
  id                SERIAL PRIMARY KEY,
  address           TEXT NOT NULL,
  city              TEXT,
  state             TEXT,
  zip               TEXT,
  unit_number       TEXT,
  property_type     TEXT DEFAULT 'Residential',
  tenant_first_name TEXT,
  tenant_last_name  TEXT,
  tenant_email      TEXT,
  tenant_phone      TEXT,
  monthly_rent      NUMERIC(10,2) NOT NULL,
  rent_due_day      INTEGER DEFAULT 1,
  lease_start       DATE,
  lease_end         DATE,
  status            TEXT DEFAULT 'active',
  notes             TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rent_payments (
  id            SERIAL PRIMARY KEY,
  unit_id       INTEGER NOT NULL REFERENCES rent_units(id) ON DELETE CASCADE,
  payment_date  DATE NOT NULL,
  amount_paid   NUMERIC(10,2) NOT NULL,
  period_month  TEXT NOT NULL,
  late_fee      NUMERIC(10,2) DEFAULT 0,
  notes         TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- Past lease terms, archived when a lease is extended (current term stays on rent_units)
CREATE TABLE IF NOT EXISTS rent_leases (
  id                SERIAL PRIMARY KEY,
  unit_id           INTEGER NOT NULL REFERENCES rent_units(id) ON DELETE CASCADE,
  lease_start       DATE,
  lease_end         DATE,
  monthly_rent      NUMERIC(10,2),
  tenant_first_name TEXT,
  tenant_last_name  TEXT,
  notes             TEXT,  -- note entered when this term was extended
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- Log of interest-due reminder emails (manual now; automated later)
CREATE TABLE IF NOT EXISTS email_reminders (
  id          SERIAL PRIMARY KEY,
  loan_id     INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  recipient   TEXT NOT NULL,
  months      TEXT[] NOT NULL,             -- 'YYYY-MM' interest months covered
  amount_due  NUMERIC(14,2) NOT NULL,
  status      TEXT NOT NULL,               -- 'sent' | 'failed'
  provider_id TEXT,                        -- Resend message id
  error       TEXT,
  trigger     TEXT NOT NULL DEFAULT 'manual',  -- 'manual' | 'auto'
  sent_by     TEXT,
  sent_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS email_reminders_loan_idx ON email_reminders (loan_id, sent_at DESC);

-- Audit log and maker-checker approvals: see scripts/migrations/2026-11-30-phase2-roles-approvals-audit.sql
-- for the full definitions (audit_log, approval_requests).

-- Migrations for existing databases:
-- ALTER TABLE loans ADD COLUMN IF NOT EXISTS wired_amount NUMERIC(14,2) DEFAULT 0;
-- ALTER TABLE suggested_payments RENAME COLUMN plaid_transaction_id TO bank_transaction_id;
-- ALTER TABLE payments ADD COLUMN IF NOT EXISTS interest_month DATE;
-- Phase 2 (roles, approvals, audit): run scripts/migrations/2026-11-30-phase2-roles-approvals-audit.sql
-- Form 1098 (borrower type, e-delivery consent, app_settings, tax_forms): run scripts/migrations/2026-12-01-tax-forms-1098.sql
-- Investment tracker (inv_companies, inv_rounds, inv_marks, inv_distributions): run scripts/migrations/2026-12-01-investments.sql
