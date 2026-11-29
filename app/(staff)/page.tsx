import { getLoans, getAlerts } from '@/app/actions';
import { getPortfolioAnalytics } from '@/lib/portfolio';
import LoanTracker from '@/app/components/LoanTracker';

export default async function Home() {
  const [loans, alerts, analytics] = await Promise.all([
    getLoans(),
    getAlerts(),
    getPortfolioAnalytics().catch(err => {
      console.error('Portfolio analytics failed', err);
      return null;
    }),
  ]);
  return <LoanTracker initialLoans={loans} alerts={alerts} analytics={analytics} />;
}
