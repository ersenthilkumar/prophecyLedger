'use client';

import { useActionState } from 'react';
import { consentTaxDocAction, verifyTaxDocAction } from '../actions';

const BTN = 'w-full h-12 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-60';

function ErrorText({ msg }: { msg: string | null }) {
  if (!msg) return null;
  return <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-3 py-2.5">{msg}</p>;
}

export function VerifyForm({ token, verifyWith }: { token: string; verifyWith: 'ssn' | 'zip' }) {
  const [error, dispatch, pending] = useActionState(verifyTaxDocAction, null);
  const isSsn = verifyWith === 'ssn';
  return (
    <form action={dispatch} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <label className="block">
        <span className="block text-sm font-semibold text-slate-800 mb-1.5">
          {isSsn ? 'Last 4 digits of your Social Security number' : 'ZIP code of the mortgaged property'}
        </span>
        <input
          name="code"
          required
          inputMode="numeric"
          autoComplete="off"
          pattern={isSsn ? '\\d{4}' : '\\d{5}'}
          maxLength={isSsn ? 4 : 5}
          className="w-full h-12 border border-slate-300 rounded-[10px] px-4 text-lg tracking-[0.3em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
        />
      </label>
      <ErrorText msg={error} />
      <button type="submit" disabled={pending} className={BTN}>{pending ? 'Checking…' : 'Continue'}</button>
    </form>
  );
}

export function ConsentForm({ token, sampleHref }: { token: string; sampleHref: string }) {
  const [error, dispatch, pending] = useActionState(consentTaxDocAction, null);
  return (
    <form action={dispatch} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <label className="flex items-start gap-3 rounded-[10px] border border-slate-200 p-3.5">
        <input type="checkbox" name="opened_sample" className="mt-0.5 w-5 h-5 accent-[#1D4ED8] shrink-0" />
        <span className="text-sm text-slate-700">
          I opened the{' '}
          <a href={sampleHref} target="_blank" rel="noopener" className="font-semibold text-[#1D4ED8] underline">sample PDF</a>{' '}
          and could read it.
        </span>
      </label>
      <label className="flex items-start gap-3 rounded-[10px] border border-slate-200 p-3.5">
        <input type="checkbox" name="agree" className="mt-0.5 w-5 h-5 accent-[#1D4ED8] shrink-0" />
        <span className="text-sm text-slate-700">
          I agree to receive my Form 1098 and future tax statements electronically instead of on paper, as described above.
        </span>
      </label>
      <ErrorText msg={error} />
      <button type="submit" disabled={pending} className={BTN}>{pending ? 'Saving…' : 'I agree, show my form'}</button>
    </form>
  );
}
