import { AuthzError, requireAllow } from '@/lib/authz';
import { audit } from '@/lib/audit';
import { getForm } from '@/lib/tax1098';
import { render1098Pdf } from '@/lib/tax1098-pdf';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await requireAllow('tax.manage');
  } catch (e) {
    return new Response(e instanceof AuthzError ? e.message : 'Not permitted.', { status: 403 });
  }
  const { id } = await params;
  const form = /^\d+$/.test(id) ? await getForm(parseInt(id)) : null;
  if (!form) return new Response('Form not found.', { status: 404 });

  const final = form.status === 'approved' || form.status === 'sent';
  const pdf = await render1098Pdf(form, { draft: !final });
  if (final) {
    await audit({
      actor: user, action: 'tax.print', entityType: 'tax_form', entityId: form.id, loanId: form.loan_id,
      summary: `Opened the ${form.tax_year} Form 1098 PDF for ${form.borrower_name}`,
    });
  }

  const name = `1098-${form.tax_year}-${form.account_number ?? form.id}${final ? '' : '-draft'}.pdf`.replace(/[^\w.-]/g, '_');
  return new Response(Buffer.from(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
