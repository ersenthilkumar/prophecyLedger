import type { NextRequest } from 'next/server';
import { AuthzError, requireAllow } from '@/lib/authz';
import { audit } from '@/lib/audit';
import { parseYear } from '@/lib/reports';
import { irsExportCsv } from '@/lib/tax1098';

/** Approved and delivered 1098s with full TINs, for IRIS upload or the accountant. */
export async function GET(req: NextRequest) {
  let user;
  try {
    user = await requireAllow('tax.manage');
  } catch (e) {
    return new Response(e instanceof AuthzError ? e.message : 'Not permitted.', { status: 403 });
  }

  const year = parseYear(req.nextUrl.searchParams.get('year'));
  const { csv, count } = await irsExportCsv(year);

  await audit({
    actor: user, action: 'tax.export', entityType: 'report', entityId: `1098-${year}`,
    summary: `Exported ${count} Form 1098 record${count !== 1 ? 's' : ''} for ${year} with full TINs (IRS filing)`,
    details: { year, count },
  });

  return new Response('﻿' + csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="1098-irs-export-${year}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
