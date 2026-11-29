-- Form 1098: borrower type, e-delivery consent, lender (filer) settings, and tax forms.
-- Run once in the Neon SQL Editor on the production database. Safe to re-run.

BEGIN;

-- Individuals get a 1098; companies (LLC, corporation, trust…) don't.
ALTER TABLE borrowers ADD COLUMN IF NOT EXISTS borrower_type TEXT NOT NULL DEFAULT 'individual';
DO $$ BEGIN
  ALTER TABLE borrowers ADD CONSTRAINT borrowers_type_check CHECK (borrower_type IN ('individual', 'company'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Consent to receive tax statements electronically (recorded when the borrower agrees online).
ALTER TABLE borrowers ADD COLUMN IF NOT EXISTS edelivery_consent_at   TIMESTAMPTZ;
ALTER TABLE borrowers ADD COLUMN IF NOT EXISTS edelivery_consent_ip   TEXT;
ALTER TABLE borrowers ADD COLUMN IF NOT EXISTS edelivery_withdrawn_at TIMESTAMPTZ;

-- Small key/value store for app-wide settings (lender details for tax forms).
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  updated_by TEXT
);

-- One Form 1098 per loan per tax year. Borrower and lender details are snapshotted when
-- the form is generated so a sent form never changes underneath you.
CREATE TABLE IF NOT EXISTS tax_forms (
  id                SERIAL PRIMARY KEY,
  form_type         TEXT NOT NULL DEFAULT '1098',
  tax_year          INTEGER NOT NULL,
  loan_id           INTEGER NOT NULL REFERENCES loans(id) ON DELETE RESTRICT,
  borrower_id       INTEGER NOT NULL REFERENCES borrowers(id) ON DELETE RESTRICT,
  status            TEXT NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft', 'approved', 'sent', 'void', 'superseded')),
  corrected         BOOLEAN NOT NULL DEFAULT FALSE,
  corrects_id       INTEGER REFERENCES tax_forms(id),

  -- Boxes
  box1_interest     NUMERIC(14,2) NOT NULL DEFAULT 0,
  box2_principal    NUMERIC(14,2) NOT NULL DEFAULT 0,
  box3_origination  DATE,
  box4_refund       NUMERIC(14,2) NOT NULL DEFAULT 0,
  box5_mip          NUMERIC(14,2) NOT NULL DEFAULT 0,
  box6_points       NUMERIC(14,2) NOT NULL DEFAULT 0,
  box7_same_address BOOLEAN NOT NULL DEFAULT FALSE,
  box8_property     TEXT,
  box9_properties   INTEGER,
  box10_other       TEXT,
  box11_acquisition DATE,
  account_number    TEXT,

  -- Snapshots
  borrower_name     TEXT NOT NULL,
  borrower_name2    TEXT,
  borrower_street   TEXT,
  borrower_city     TEXT,
  borrower_state    TEXT,
  borrower_zip      TEXT,
  borrower_email    TEXT,
  borrower_tin_last4 TEXT,
  lender            JSONB NOT NULL DEFAULT '{}'::jsonb,

  -- Workflow
  created_by        TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  approved_by       TEXT,
  approved_at       TIMESTAMPTZ,
  sent_by           TEXT,
  sent_at           TIMESTAMPTZ,
  sent_to           TEXT,
  mailed_at         TIMESTAMPTZ,
  mailed_by         TEXT,
  viewed_at         TIMESTAMPTZ,
  downloaded_at     TIMESTAMPTZ,
  voided_at         TIMESTAMPTZ,
  voided_by         TEXT,
  void_reason       TEXT,

  -- Secure borrower link
  access_token_hash TEXT,
  access_expires_at TIMESTAMPTZ,
  failed_attempts   INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS tax_forms_active_uniq
  ON tax_forms (form_type, tax_year, loan_id) WHERE status NOT IN ('void', 'superseded');
CREATE INDEX IF NOT EXISTS tax_forms_year_idx ON tax_forms (tax_year, status);
CREATE UNIQUE INDEX IF NOT EXISTS tax_forms_token_idx ON tax_forms (access_token_hash) WHERE access_token_hash IS NOT NULL;

COMMIT;
