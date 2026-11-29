import { findByToken } from '@/lib/tax1098';
import { renderSamplePdf } from '@/lib/tax1098-pdf';

/** Test PDF shown before consent, so the borrower confirms they can open the format. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const f = await findByToken(token);
  if (!f || f.status !== 'sent') return new Response('Not found.', { status: 404 });
  const pdf = await renderSamplePdf(f.lender.name);
  return new Response(Buffer.from(pdf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="sample.pdf"', 'Cache-Control': 'no-store' },
  });
}
