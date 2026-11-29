import Link from 'next/link';
import { connection } from 'next/server';
import { getCurrentUser, modeFor } from '@/lib/authz';
import { getForm, reviewChecks } from '@/lib/tax1098';
import TaxFormReview from './TaxFormReview';

export default async function TaxFormPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const user = await getCurrentUser();
  const allowed = !!user && modeFor(user.role, 'tax.manage') !== 'deny';
  const form = allowed && /^\d+$/.test(id) ? await getForm(parseInt(id)) : null;

  if (!form) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="bg-white border border-slate-200 rounded-[14px] p-6">
          <h1 className="text-base font-bold text-slate-900">{allowed ? 'Form not found' : "You don't have access to tax forms"}</h1>
          <Link href="/tax-forms" className="mt-3 inline-block text-sm font-semibold text-[#1D4ED8]">Back to Form 1098</Link>
        </div>
      </div>
    );
  }

  return <TaxFormReview form={form} checks={reviewChecks(form)} />;
}
