import { notFound } from 'next/navigation';
import { getLoanById, getPayments, getLoanAuditTrail } from '@/app/actions';
import LedgerView from './LedgerView';

export default async function LedgerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loanId = parseInt(id);
  if (isNaN(loanId)) notFound();

  const [loan, payments, audit] = await Promise.all([
    getLoanById(loanId),
    getPayments(loanId),
    getLoanAuditTrail(loanId).catch(() => []),
  ]);
  if (!loan) notFound();

  return <LedgerView loan={loan} payments={payments} audit={audit} />;
}
