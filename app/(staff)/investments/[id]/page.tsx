import Link from 'next/link';
import { connection } from 'next/server';
import { getCompanySummary, getDistributions, getMarks, getRounds } from '@/lib/investments';
import CompanyView from './CompanyView';

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const companyId = /^\d+$/.test(id) ? parseInt(id) : 0;
  const company = companyId ? await getCompanySummary(companyId) : null;

  if (!company) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="bg-white border border-slate-200 rounded-[14px] p-6">
          <h1 className="text-base font-bold text-slate-900">Company not found</h1>
          <Link href="/investments" className="mt-3 inline-block text-sm font-semibold text-[#1D4ED8]">Back to investments</Link>
        </div>
      </div>
    );
  }

  const [rounds, marks, distributions] = await Promise.all([getRounds(companyId), getMarks(companyId), getDistributions(companyId)]);
  return <CompanyView company={company} rounds={rounds} marks={marks} distributions={distributions} />;
}
