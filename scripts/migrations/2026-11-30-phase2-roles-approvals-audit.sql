-- Phase 2: users & roles, maker-checker approvals, audit log.
-- Run once in the Neon SQL Editor on the production database, AFTER taking a backup
-- (node scripts/backup-db.mjs). Safe to re-run: every statement is idempotent.

BEGIN;

-- 1. Roles and account status on users.
--    Existing users are backfilled as 'admin' so nobody is locked out; new users default to 'viewer'.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'admin';
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';
ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_role_check
    CHECK (role IN ('admin', 'credit_officer', 'servicer', 'accountant', 'viewer'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Audit log: one row per change, never updated or deleted by the app.
CREATE TABLE IF NOT EXISTS audit_log (
  id           BIGSERIAL PRIMARY KEY,
  at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name   TEXT,                    -- kept even if the user is later removed
  actor_role   TEXT,
  action       TEXT NOT NULL,           -- e.g. 'payment.recorded', 'approval.approved'
  entity_type  TEXT NOT NULL,           -- 'loan' | 'payment' | 'borrower' | 'user' | 'approval' | ...
  entity_id    TEXT,
  loan_id      INTEGER,                 -- no FK: history outlives deleted loans
  summary      TEXT NOT NULL,
  details      JSONB                    -- before/after changes, approval ids, etc.
);
CREATE INDEX IF NOT EXISTS audit_log_at_idx   ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS audit_log_loan_idx ON audit_log (loan_id, at DESC);

-- 3. Approval requests (maker-checker).
CREATE TABLE IF NOT EXISTS approval_requests (
  id               SERIAL PRIMARY KEY,
  type             TEXT NOT NULL,       -- 'loan.create' | 'loan.edit_terms' | 'loan.status' | 'payment.record'
                                        -- | 'payment.waive_fee' | 'payment.edit' | 'payment.delete'
  status           TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | cancelled | failed
  loan_id          INTEGER,
  summary          TEXT NOT NULL,
  amount           NUMERIC(14,2),
  changes          JSONB NOT NULL DEFAULT '[]',      -- [{field, before, after}]
  payload          JSONB NOT NULL,                   -- what to apply on approval
  reason           TEXT,
  requested_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  requested_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_by_name  TEXT,
  decided_at       TIMESTAMPTZ,
  decision_comment TEXT,
  error            TEXT
);
CREATE INDEX IF NOT EXISTS approval_requests_status_idx ON approval_requests (status, requested_at DESC);

COMMIT;
