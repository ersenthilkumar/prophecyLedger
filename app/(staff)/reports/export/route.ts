import type { NextRequest } from 'next/server';
import { AuthzError, requireAllow } from '@/lib/authz';
import { audit } from '@/lib/audit';
import { getInterestSummary, interestSummaryCsv, parseYear } from '@/lib/reports';

export async function GET(req: NextRequest) {
  let user;
  try {
    user = await requireAllow('reports.export');
  } catch (e) {
    const msg = e instanceof AuthzError ? e.message : 'Not permitted.';
    return new Response(msg, { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  const year = parseYear(req.nextUrl.searchParams.get('year'));
  const summary = await getInterestSummary(year);

  await audit({
    actor: user,
    action: 'report.export',
    entityType: 'report',
    entityId: `interest-summary-${year}`,
    summary: `Exported ${year} year-end interest summary (${summary.rows.length} borrowers)`,
    details: { year, borrowers: summary.rows.length, interest: summary.totals.interest },
  });

  // BOM so Excel opens it as UTF-8.
  return new Response('﻿' + interestSummaryCsv(summary), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="interest-summary-${year}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
