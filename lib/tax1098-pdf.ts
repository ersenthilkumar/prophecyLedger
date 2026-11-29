/* Substitute Form 1098, Copy B (For Payer/Borrower), as a PDF. Page 1 is the statement,
 * page 2 the borrower instructions. Compare with the current IRS form before relying on it. */

import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatTin, maskedSsn, type TaxForm } from './tax1098-shared';

const W = 612, H = 792, M = 36;
const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.35, 0.39, 0.45);
const LINE = rgb(0.2, 0.2, 0.2);

/** Standard PDF fonts only cover Latin-1: drop accents, replace anything else. */
function clean(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const para of clean(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > width && line) { lines.push(line); line = word; }
      else line = next;
    }
    lines.push(line);
  }
  return lines;
}

const money = (n: number) => n ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
const mdy = (ymd: string | null) => {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-');
  return `${m}/${d}/${y}`;
};

type Fonts = { reg: PDFFont; bold: PDFFont };

/** A labelled cell. top is measured from the top of the page. */
function cell(page: PDFPage, f: Fonts, x: number, top: number, w: number, h: number, label: string, value: string | string[] = '', opts: { money?: boolean; size?: number } = {}) {
  page.drawRectangle({ x, y: H - top - h, width: w, height: h, borderColor: LINE, borderWidth: 0.6 });
  let ly = H - top - 8;
  for (const l of wrap(label, f.reg, 6.2, w - 6)) {
    page.drawText(l, { x: x + 3, y: ly, size: 6.2, font: f.reg, color: MUTED });
    ly -= 7.4;
  }
  const size = opts.size ?? 9.5;
  const values = (Array.isArray(value) ? value : [value]).filter(v => v !== '');
  let vy = ly - size + 3;
  for (const v of values) {
    for (const l of wrap(v, f.bold, size, w - (opts.money ? 16 : 8))) {
      if (vy < H - top - h + 3) return;
      page.drawText(l, { x: x + (opts.money ? 12 : 4), y: vy, size, font: f.bold, color: INK });
      vy -= size + 2;
    }
  }
  if (opts.money) page.drawText('$', { x: x + 4, y: ly - size + 3, size, font: f.reg, color: INK });
}

function checkbox(page: PDFPage, x: number, y: number, checked: boolean) {
  page.drawRectangle({ x, y, width: 8, height: 8, borderColor: LINE, borderWidth: 0.8 });
  if (checked) {
    page.drawLine({ start: { x: x + 1.5, y: y + 4 }, end: { x: x + 3.5, y: y + 1.5 }, thickness: 1.2, color: INK });
    page.drawLine({ start: { x: x + 3.5, y: y + 1.5 }, end: { x: x + 7, y: y + 7 }, thickness: 1.2, color: INK });
  }
}

function paragraph(page: PDFPage, font: PDFFont, text: string, x: number, top: number, width: number, size: number, color = INK): number {
  let y = H - top;
  for (const l of wrap(text, font, size, width)) {
    page.drawText(l, { x, y, size, font, color });
    y -= size + 2.6;
  }
  return H - y; // new top
}

const LEGEND =
  'Copy B For Payer/Borrower. The information in boxes 1 through 9 and 11 is important tax information and is being ' +
  'furnished to the IRS. If you are required to file a return, a negligence penalty or other sanction may be imposed on ' +
  'you if the IRS determines that an underpayment of tax results because you overstated a deduction for this mortgage ' +
  'interest or for these points, reported in boxes 1 and 6; or because you didn\'t report the refund of interest (box 4); ' +
  'or because you claimed a nondeductible item.';

const CAUTION =
  'Caution: The amount shown may not be fully deductible by you. Limits based on the loan amount and the cost and value ' +
  'of the secured property may apply. Also, you may only deduct interest to the extent it was incurred by you, actually ' +
  'paid by you, and not reimbursed by another person.';

const INSTRUCTIONS: [string, string][] = [
  ['', 'A person (including a financial institution, a governmental unit, and a cooperative housing corporation) who is ' +
    'engaged in a trade or business and, in the course of that trade or business, received from you at least $600 of ' +
    'mortgage interest (including certain points) on any one mortgage in the calendar year must furnish this statement to you.'],
  ['', 'If you received this statement as the payer of record on a mortgage on which there are other borrowers, furnish each ' +
    'of the other borrowers with information about the proper distribution of amounts reported on this form. Each borrower ' +
    'is entitled to deduct only the amount they paid and points paid by the seller that represent their share of the amount ' +
    'allowable. For more information, see Pub. 936 and Pub. 535.'],
  ['', 'If your mortgage payments were subsidized by a government agency, you may not be able to deduct the amount of the subsidy.'],
  ["Payer's/Borrower's TIN.", 'For your protection, this form may show only the last four digits of your TIN (SSN, ITIN, ' +
    'ATIN, or EIN). However, the issuer has reported your complete TIN to the IRS.'],
  ['Account number.', 'May show an account or other unique number the lender has assigned to distinguish your account.'],
  ['Box 1.', 'Shows the mortgage interest received by the recipient/lender during the year. This amount includes interest on ' +
    'any obligation secured by real property, including a mortgage, home equity loan, or line of credit. This amount ' +
    "doesn't include points, government subsidy payments, or seller payments on a buydown mortgage. Such amounts are " +
    'deductible by you only in certain circumstances. If you prepaid interest in the year that accrued in full by January ' +
    '15 of the following year, this prepaid interest may be included in box 1. If you are a sole proprietor, or report ' +
    'rental income on Schedule E, see the instructions for those forms.'],
  ['Box 2.', 'Shows the outstanding principal on the mortgage as of January 1 of the year shown. If the mortgage originated ' +
    'during that year, shows the mortgage principal as of the date of origination.'],
  ['Box 3.', 'Shows the date of the mortgage origination.'],
  ['Box 4.', "Shows any refund or credit of overpaid interest you received. Don't deduct this amount. Instead, see the " +
    'instructions for Schedule A (Form 1040) and Pub. 936.'],
  ['Box 5.', 'Shows mortgage insurance premiums the recipient/lender received, if any.'],
  ['Box 6.', 'Not all points are reportable to you. Box 6 shows points you or the seller paid this year for the purchase of ' +
    'your principal residence that are required to be reported to you.'],
  ['Box 7.', 'If the address of the property securing the mortgage is the same as your mailing address, the box is checked. ' +
    'Otherwise, the address or description is entered in box 8.'],
  ['Box 8.', 'Shows the address or description of the property securing the mortgage.'],
  ['Box 9.', 'If more than one property secures the loan, shows the number of properties.'],
  ['Box 10.', 'The recipient/lender may use this box to give you other information, such as real estate taxes or insurance paid from escrow.'],
  ['Box 11.', 'If the recipient/lender acquired the loan during the year shown, shows the date of acquisition.'],
  ['Future developments.', 'For the latest information about developments related to Form 1098 and its instructions, go to www.irs.gov/Form1098.'],
];

export async function render1098Pdf(form: TaxForm, opts: { draft?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Form 1098 ${form.tax_year} - ${clean(form.borrower_name)}`);
  doc.setAuthor(clean(form.lender.name) || 'Lender');
  doc.setSubject('Mortgage Interest Statement, Copy B For Payer/Borrower');
  const f: Fonts = { reg: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const L = form.lender;

  /* ── Page 1: the statement ── */
  const p = doc.addPage([W, H]);

  checkbox(p, M, H - 46, form.corrected);
  p.drawText('CORRECTED (if checked)', { x: M + 12, y: H - 45, size: 7.5, font: f.bold, color: INK });

  p.drawText('Mortgage', { x: M, y: H - 70, size: 15, font: f.bold, color: INK });
  p.drawText('Interest Statement', { x: M, y: H - 87, size: 15, font: f.bold, color: INK });
  p.drawText(`Form 1098`, { x: 300, y: H - 66, size: 13, font: f.bold, color: INK });
  p.drawText(`For calendar year ${form.tax_year}`, { x: 300, y: H - 82, size: 9, font: f.reg, color: INK });
  p.drawText('OMB No. 1545-1380', { x: 300, y: H - 95, size: 7, font: f.reg, color: MUTED });
  p.drawText('Copy B', { x: 470, y: H - 66, size: 13, font: f.bold, color: INK });
  p.drawText('For Payer/Borrower', { x: 470, y: H - 82, size: 9, font: f.bold, color: INK });

  const top = 110, lx = M, lw = 270, rx = M + 270, rw = 270;

  // Left column
  const cityLine = [L.city, [L.state, L.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  cell(p, f, lx, top, lw, 96,
    "RECIPIENT'S/LENDER'S name, street address, city or town, state or province, country, ZIP or foreign postal code, and telephone no.",
    [L.name, L.street, cityLine, L.phone], { size: 9 });
  cell(p, f, lx, top + 96, lw / 2, 36, "RECIPIENT'S/LENDER'S TIN", formatTin(L.tin, 'ein'));
  cell(p, f, lx + lw / 2, top + 96, lw / 2, 36, "PAYER'S/BORROWER'S TIN", maskedSsn(form.borrower_tin_last4));
  cell(p, f, lx, top + 132, lw, 48, "PAYER'S/BORROWER'S name", [form.borrower_name, form.borrower_name2 ?? '']);
  cell(p, f, lx, top + 180, lw, 34, 'Street address (including apt. no.)', form.borrower_street ?? '');
  const bCity = [form.borrower_city, [form.borrower_state, form.borrower_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  cell(p, f, lx, top + 214, lw, 34, 'City or town, state or province, country, and ZIP or foreign postal code', bCity);
  cell(p, f, lx, top + 248, lw / 2, 40, '9 Number of properties securing the mortgage', form.box9_properties ? String(form.box9_properties) : '');
  cell(p, f, lx + lw / 2, top + 248, lw / 2, 40, '10 Other', form.box10_other ?? '', { size: 8 });
  cell(p, f, lx, top + 288, lw, 34, 'Account number (see instructions)', form.account_number ?? '');

  // Right column
  cell(p, f, rx, top, rw, 48, '1 Mortgage interest received from payer(s)/borrower(s)', money(form.box1_interest), { money: true, size: 11 });
  cell(p, f, rx, top + 48, rw / 2, 40, '2 Outstanding mortgage principal', money(form.box2_principal), { money: true });
  cell(p, f, rx + rw / 2, top + 48, rw / 2, 40, '3 Mortgage origination date', mdy(form.box3_origination));
  cell(p, f, rx, top + 88, rw / 2, 40, '4 Refund of overpaid interest', money(form.box4_refund), { money: true });
  cell(p, f, rx + rw / 2, top + 88, rw / 2, 40, '5 Mortgage insurance premiums', money(form.box5_mip), { money: true });
  cell(p, f, rx, top + 128, rw, 36, '6 Points paid on purchase of principal residence', money(form.box6_points), { money: true });
  cell(p, f, rx, top + 164, rw, 44,
    "7 If address of property securing mortgage is the same as PAYER'S/BORROWER'S address, the box is checked, or the address or description is entered in box 8.");
  checkbox(p, rx + rw - 16, H - (top + 164) - 36, form.box7_same_address);
  cell(p, f, rx, top + 208, rw, 80, '8 Address or description of property securing mortgage', form.box8_property ?? '', { size: 9 });
  cell(p, f, rx, top + 288, rw, 34, '11 Mortgage acquisition date', mdy(form.box11_acquisition));

  // Legend
  const t = paragraph(p, f.bold, LEGEND, M, top + 340, W - 2 * M, 8);
  paragraph(p, f.reg, CAUTION, M, t + 8, W - 2 * M, 8);

  // Footer
  p.drawLine({ start: { x: M, y: 56 }, end: { x: W - M, y: 56 }, thickness: 0.6, color: LINE });
  p.drawText('Form 1098 (Keep for your records)', { x: M, y: 44, size: 8, font: f.bold, color: INK });
  p.drawText('www.irs.gov/Form1098', { x: 250, y: 44, size: 8, font: f.reg, color: INK });
  p.drawText('Department of the Treasury - Internal Revenue Service', { x: 370, y: 44, size: 8, font: f.reg, color: INK });
  p.drawText('Substitute statement furnished by the recipient/lender.', { x: M, y: 32, size: 6.5, font: f.reg, color: MUTED });

  /* ── Page 2: instructions ── */
  const q = doc.addPage([W, H]);
  q.drawText('Instructions for Payer/Borrower', { x: M, y: H - 54, size: 13, font: f.bold, color: INK });
  let y = 74;
  for (const [head, body] of INSTRUCTIONS) {
    if (head) {
      const hw = f.bold.widthOfTextAtSize(head, 8.5);
      q.drawText(head, { x: M, y: H - y - 8.5, size: 8.5, font: f.bold, color: INK });
      // Body continues after the heading on the first line, then wraps at full width.
      const lines = wrap(body, f.reg, 8.5, W - 2 * M - hw - 4);
      q.drawText(lines[0] ?? '', { x: M + hw + 4, y: H - y - 8.5, size: 8.5, font: f.reg, color: INK });
      const rest = lines.slice(1).join(' ');
      y = rest ? paragraph(q, f.reg, rest, M, y + 8.5 + 11.1, W - 2 * M, 8.5) - 8.5 : y + 11.1;
    } else {
      y = paragraph(q, f.reg, body, M, y + 8.5, W - 2 * M, 8.5) - 8.5;
    }
    y += 7;
  }

  if (opts.draft) {
    for (const page of [p, q]) {
      page.drawText('DRAFT - NOT FOR DISTRIBUTION', {
        x: 90, y: 230, size: 34, font: f.bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.18, rotate: degrees(35),
      });
    }
  }

  return doc.save();
}

/** One-page test PDF the borrower opens before consenting, to show they can view the format. */
export async function renderSamplePdf(lenderName: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Sample document');
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = doc.addPage([W, H]);
  p.drawText('Sample document', { x: M, y: H - 72, size: 20, font: bold, color: INK });
  paragraph(p, reg,
    `If you can read this page, your device can open the PDF format ${clean(lenderName) || 'your lender'} uses for tax ` +
    'statements. Close this tab and return to the previous page to continue.',
    M, 110, W - 2 * M, 12);
  return doc.save();
}
