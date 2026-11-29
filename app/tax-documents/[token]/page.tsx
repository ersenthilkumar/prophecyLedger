import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import { accessCookieName, findByToken, hasConsent, verifyAccess } from '@/lib/tax1098';
import { ConsentForm, VerifyForm } from './TaxDocumentForms';

export const metadata: Metadata = { title: 'Your tax document', robots: { index: false, follow: false } };

function Shell({ lender, children }: { lender?: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 sm:py-16">
      <div className="max-w-xl mx-auto">
        {lender && <p className="text-xs font-semibold text-slate-600 tracking-[0.08em] uppercase mb-3">{lender}</p>}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">{children}</div>
        <p className="mt-6 text-xs text-slate-500 text-center">This page is private to you. Don&apos;t forward the link.</p>
      </div>
    </main>
  );
}

function Message({ lender, title, body }: { lender?: string; title: string; body: React.ReactNode }) {
  return (
    <Shell lender={lender}>
      <h1 className="font-display text-xl font-bold text-slate-900">{title}</h1>
      <div className="text-sm text-slate-600 leading-relaxed">{body}</div>
    </Shell>
  );
}

export default async function TaxDocumentPage({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const f = await findByToken(token);

  if (!f) {
    return <Message title="This link isn't valid" body="It may have been replaced by a newer email. Check your inbox for the latest message from your lender." />;
  }

  const L = f.lender;
  const lender = L.name || 'Your lender';
  const contact = [L.phone, [L.street, L.city, [L.state, L.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(' · ');

  if (f.status === 'superseded' || f.status === 'void') {
    return <Message lender={lender} title="This form was replaced" body={<>A corrected form will be sent separately. Questions? Contact {lender}{contact ? ` (${contact})` : ''}.</>} />;
  }
  if (f.status !== 'sent' || f.expired) {
    return <Message lender={lender} title="This link has expired" body={<>Contact {lender}{contact ? ` (${contact})` : ''} for a copy of your form.</>} />;
  }
  if (f.locked) {
    return <Message lender={lender} title="This link is locked" body={<>There were too many unsuccessful attempts. Contact {lender}{contact ? ` (${contact})` : ''} and ask for a new link.</>} />;
  }

  const title = `Your ${f.tax_year} Form 1098${f.corrected ? ' (corrected)' : ''}`;
  const verified = verifyAccess((await cookies()).get(accessCookieName(f.id))?.value, f.id);

  if (!verified) {
    return (
      <Shell lender={lender}>
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">{title}</h1>
          <p className="mt-2 text-sm text-slate-600">Mortgage Interest Statement for {f.borrower_name}. First, confirm it&apos;s you.</p>
        </div>
        <VerifyForm token={token} verifyWith={f.verify_with} />
      </Shell>
    );
  }

  if (!hasConsent(f)) {
    return (
      <Shell lender={lender}>
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Receive your tax statements electronically</h1>
          <p className="mt-2 text-sm text-slate-600">
            The law requires your agreement before we can provide your Form 1098 electronically. Please read the following.
          </p>
        </div>
        <ul className="space-y-3 text-sm text-slate-700 leading-relaxed list-disc pl-5">
          <li><strong>Paper is the default.</strong> If you don&apos;t agree, we&apos;ll mail you a paper Form 1098 at no cost.</li>
          <li><strong>What this covers.</strong> Your {f.tax_year} Form 1098 and the Form 1098s we provide for later years for this loan, until you withdraw your consent.</li>
          <li><strong>Paper copy any time.</strong> Even after agreeing, you can ask for a paper copy free of charge by contacting {lender}{contact ? ` (${contact})` : ''}. Asking for a paper copy doesn&apos;t withdraw your consent.</li>
          <li><strong>Withdrawing.</strong> You can withdraw your consent at any time by contacting {lender} in writing or by email. Withdrawal applies to statements provided after we receive it, and we&apos;ll confirm it in writing. It doesn&apos;t affect statements already provided.</li>
          <li><strong>When electronic delivery ends.</strong> We may stop providing statements electronically, for example after your loan is paid off or if we no longer offer it. If so, we&apos;ll mail them.</li>
          <li><strong>Keeping your details current.</strong> Tell {lender} if your email or mailing address changes.</li>
          <li><strong>What you need.</strong> An internet connection, a current web browser, and software that opens PDF files (built into most phones, tablets and computers). Statements stay available at this link until October 31, {f.tax_year + 1}. Download and save a copy for your records.</li>
        </ul>
        <ConsentForm token={token} sampleHref={`/tax-documents/${token}/sample`} />
      </Shell>
    );
  }

  return (
    <Shell lender={lender}>
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">
          Mortgage Interest Statement (Copy B) for {f.borrower_name}, account {f.account_number}.
        </p>
      </div>
      <a
        href={`/tax-documents/${token}/pdf`}
        className="flex items-center justify-center w-full h-12 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors"
      >
        Download your Form 1098 (PDF)
      </a>
      <p className="text-sm text-slate-600 leading-relaxed">
        Save a copy for your records. You may need it to claim the mortgage interest deduction. For a free paper copy, or to stop
        receiving statements electronically, contact {lender}{contact ? ` (${contact})` : ''}.
      </p>
    </Shell>
  );
}
