import { getSuggestedPayments, getPendingSuggestionsCount } from '@/app/actions/import';
import { getLoans } from '@/app/actions';
import SuggestionsView from './SuggestionsView';

export default async function SuggestionsPage() {
  const [suggestions, count, loans] = await Promise.all([
    getSuggestedPayments(),
    getPendingSuggestionsCount(),
    getLoans(),
  ]);
  return (
    <SuggestionsView
      suggestions={suggestions}
      totalPending={count}
      loans={loans}
    />
  );
}
