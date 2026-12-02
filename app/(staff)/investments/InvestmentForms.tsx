'use client';

import { useState } from 'react';
import {
  COMPANY_STATUSES, COMPANY_STATUS_LABELS, INSTRUMENTS, INSTRUMENT_LABELS, ROUNDS, ROUND_LABELS, ROUND_STATUSES,
  ROUND_STATUS_LABELS, type Company, type Instrument, type InvestmentRound,
} from '@/lib/investments-shared';

export const BTN_PRIMARY = 'h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-50';
export const BTN_SECONDARY = 'h-11 px-4 inline-flex items-center justify-center rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors disabled:opacity-50';
export const BTN_DANGER = 'h-11 px-4 rounded-[10px] border border-red-200 bg-white text-red-700 text-sm font-semibold hover:bg-red-50 transition-colors disabled:opacity-50';
export const INPUT = 'h-11 w-full border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]';

export function Field({ label, children, wide, hint }: { label: string; children: React.ReactNode; wide?: boolean; hint?: string }) {
  return (
    <label className={`flex flex-col gap-1.5 ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="text-xs font-semibold text-slate-700">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export function Modal({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[92vh] ring-1 ring-black/5">
        <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close"
            className="w-11 h-11 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors text-lg">✕</button>
        </div>
        <div className="overflow-y-auto px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

const num = (v: number | null | undefined) => (v == null ? '' : String(v));

export function CompanyFields({ c }: { c?: Company }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Field label="Company name *"><input name="name" required defaultValue={c?.name ?? ''} className={INPUT} /></Field>
      <Field label="Legal name"><input name="legal_name" defaultValue={c?.legal_name ?? ''} className={INPUT} placeholder="Acme Robotics, Inc." /></Field>
      <Field label="Sector"><input name="sector" defaultValue={c?.sector ?? ''} className={INPUT} placeholder="Fintech, SaaS, Health…" /></Field>
      <Field label="Location"><input name="location" defaultValue={c?.location ?? ''} className={INPUT} placeholder="Austin, TX" /></Field>
      <Field label="Website"><input name="website" defaultValue={c?.website ?? ''} className={INPUT} placeholder="acme.com" /></Field>
      <Field label="Founders"><input name="founders" defaultValue={c?.founders ?? ''} className={INPUT} /></Field>
      <Field label="Contact name"><input name="contact_name" defaultValue={c?.contact_name ?? ''} className={INPUT} /></Field>
      <Field label="Contact email"><input name="contact_email" type="email" defaultValue={c?.contact_email ?? ''} className={INPUT} /></Field>
      {c && (
        <Field label="Status">
          <select name="status" defaultValue={c.status} className={INPUT}>
            {COMPANY_STATUSES.map(s => <option key={s} value={s}>{COMPANY_STATUS_LABELS[s]}</option>)}
          </select>
        </Field>
      )}
      <Field label="Description" wide><input name="description" defaultValue={c?.description ?? ''} className={INPUT} placeholder="What the company does" /></Field>
      <Field label="Notes" wide><textarea name="notes" defaultValue={c?.notes ?? ''} rows={2} className={`${INPUT} h-auto py-2.5`} /></Field>
    </div>
  );
}

/** Investment fields; valuation fields change with the instrument. With copy, r pre-fills a new record (date left blank). */
export function RoundFields({ r, required = true, copy = false }: { r?: InvestmentRound; required?: boolean; copy?: boolean }) {
  const [instrument, setInstrument] = useState<Instrument>(r?.instrument ?? 'equity');
  const priced = instrument === 'equity' || instrument === 'warrant' || instrument === 'other';
  const convertible = instrument === 'safe' || instrument === 'convertible_note';
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Field label={`Round${required ? ' *' : ''}`}>
        <select name="round" defaultValue={r?.round ?? 'seed'} className={INPUT}>
          {ROUNDS.map(x => <option key={x} value={x}>{ROUND_LABELS[x]}</option>)}
        </select>
      </Field>
      <Field label={`Instrument${required ? ' *' : ''}`}>
        <select name="instrument" value={instrument} onChange={e => setInstrument(e.target.value as Instrument)} className={INPUT}>
          {INSTRUMENTS.map(x => <option key={x} value={x}>{INSTRUMENT_LABELS[x]}</option>)}
        </select>
      </Field>
      <Field label={`Date invested${required ? ' *' : ''}`}>
        <input type="date" name="investment_date" required={required} defaultValue={copy ? '' : r?.investment_date ?? ''} className={INPUT} />
      </Field>
      <Field label={`Amount invested${required ? ' *' : ''}`}>
        <input type="number" name="amount" min="0" step="0.01" required={required} defaultValue={num(r?.amount)} className={INPUT} placeholder="250000" />
      </Field>
      <Field label="Investing entity" hint="Which fund or LLC made the investment">
        <input name="investing_entity" defaultValue={r?.investing_entity ?? ''} className={INPUT} />
      </Field>
      <Field label="Lead investor"><input name="lead_investor" defaultValue={r?.lead_investor ?? ''} className={INPUT} /></Field>
      <Field label="Total round size"><input type="number" name="round_size" min="0" step="0.01" defaultValue={num(r?.round_size)} className={INPUT} /></Field>
      {r && !copy && (
        <Field label="Status">
          <select name="status" defaultValue={r.status} className={INPUT}>
            {ROUND_STATUSES.map(x => <option key={x} value={x}>{ROUND_STATUS_LABELS[x]}</option>)}
          </select>
        </Field>
      )}

      {priced && (
        <>
          <Field label="Pre-money valuation"><input type="number" name="pre_money" min="0" step="0.01" defaultValue={num(r?.pre_money)} className={INPUT} /></Field>
          <Field label="Post-money valuation" hint="Filled from pre-money + round size if left blank">
            <input type="number" name="post_money" min="0" step="0.01" defaultValue={num(r?.post_money)} className={INPUT} />
          </Field>
          <Field label="Shares purchased"><input type="number" name="shares" min="0" step="any" defaultValue={num(r?.shares)} className={INPUT} /></Field>
          <Field label="Price per share"><input type="number" name="price_per_share" min="0" step="any" defaultValue={num(r?.price_per_share)} className={INPUT} /></Field>
          <Field label="Ownership %" hint="Calculated from amount ÷ post-money if left blank">
            <input type="number" name="ownership_pct" min="0" max="100" step="any" defaultValue={num(r?.ownership_pct)} className={INPUT} />
          </Field>
        </>
      )}
      {convertible && (
        <>
          <Field label="Valuation cap"><input type="number" name="valuation_cap" min="0" step="0.01" defaultValue={num(r?.valuation_cap)} className={INPUT} /></Field>
          <Field label="Discount %"><input type="number" name="discount_pct" min="0" max="100" step="any" defaultValue={num(r?.discount_pct)} className={INPUT} placeholder="20" /></Field>
        </>
      )}
      {instrument === 'convertible_note' && (
        <>
          <Field label="Note interest rate %"><input type="number" name="note_rate" min="0" step="any" defaultValue={num(r?.note_rate)} className={INPUT} /></Field>
          <Field label="Note maturity date"><input type="date" name="note_maturity" defaultValue={r?.note_maturity ?? ''} className={INPUT} /></Field>
        </>
      )}
      <Field label="Notes" wide><textarea name="notes" defaultValue={r?.notes ?? ''} rows={2} className={`${INPUT} h-auto py-2.5`} /></Field>
    </div>
  );
}
