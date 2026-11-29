import { connection } from 'next/server';
import { auth } from '@/auth';
import { getReminderCandidates } from '@/lib/reminders';
import RemindersView from './RemindersView';

export default async function RemindersPage() {
  await connection();
  const session = await auth();
  let candidates: Awaited<ReturnType<typeof getReminderCandidates>> | null = null;
  let msg = '';
  try {
    candidates = await getReminderCandidates();
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (candidates) {
    return <RemindersView candidates={candidates} userEmail={session?.user?.email ?? ''} />;
  }

  const missing = msg.includes('email_reminders') && msg.includes('does not exist');
  return (
      <div className="min-h-screen bg-[#F2F5FB] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-8 max-w-lg w-full">
          <h2 className="text-lg font-bold text-slate-800 mb-2">Database setup required</h2>
          {missing ? (
            <>
              <p className="text-slate-500 text-sm mb-4">
                Reminders need the <code className="bg-slate-100 px-1 rounded text-xs">email_reminders</code> table.
                Run this in your Neon SQL Editor:
              </p>
              <pre className="bg-slate-900 text-emerald-300 text-xs rounded-xl p-4 overflow-x-auto whitespace-pre-wrap">{`CREATE TABLE IF NOT EXISTS email_reminders (
  id          SERIAL PRIMARY KEY,
  loan_id     INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  recipient   TEXT NOT NULL,
  months      TEXT[] NOT NULL,
  amount_due  NUMERIC(14,2) NOT NULL,
  status      TEXT NOT NULL,
  provider_id TEXT,
  error       TEXT,
  trigger     TEXT NOT NULL DEFAULT 'manual',
  sent_by     TEXT,
  sent_at     TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS email_reminders_loan_idx
  ON email_reminders (loan_id, sent_at DESC);`}</pre>
            </>
          ) : (
            <p className="text-red-500 text-sm font-mono">{msg}</p>
          )}
        </div>
      </div>
  );
}
