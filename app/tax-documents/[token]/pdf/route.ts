import { cookies } from 'next/headers';
import { audit } from '@/lib/audit';
import { accessCookieName, findByToken, hasConsent, markDownloaded, verifyAccess } from '@/lib/tax1098';
import { render1098Pdf } from '@/lib/tax1098-pdf';

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const f = await findByToken(token);
  if (!f || f.status !== 'sent' || f.expired || f.locked) return new Response('This link is no longer valid.', { status: 404 });
  if (!verifyAccess((await cookies()).get(accessCookieName(f.id))?.value, f.id) || !hasConsent(f)) {
    return Response.redirect(new URL(`/tax-documents/${token}`, _req.url), 303);
  }

  const pdf = await render1098Pdf(f);
  if (!f.downloaded_at) {
    await audit({
      actor: null, action: 'tax.borrower_download', entityType: 'tax_form', entityId: f.id, loanId: f.loan_id,
      summary: `${f.borrower_name} downloaded their ${f.tax_year} Form 1098`,
    });
  }
  await markDownloaded(f.id);

  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="Form-1098-${f.tax_year}.pdf"`,
      'Cache-Control': 'no-store, private',
    },
  });
}
