/* Form 1098 types and pure helpers, safe to import from client components. */

/** IRS filing threshold: mortgage interest of $600 or more received from an individual. */
export const TAX_THRESHOLD = 600;

export type Lender = { name: string; street: string; city: string; state: string; zip: string; phone: string; tin: string };
export const EMPTY_LENDER: Lender = { name: '', street: '', city: '', state: '', zip: '', phone: '', tin: '' };
export const LENDER_LABELS: Record<keyof Lender, string> = {
  name: 'Lender name', street: 'Street address', city: 'City', state: 'State', zip: 'ZIP', phone: 'Phone', tin: 'Lender TIN (EIN)',
};

export function missingLenderFields(l: Lender): string[] {
  return (Object.keys(LENDER_LABELS) as (keyof Lender)[]).filter(k => !l[k]?.trim()).map(k => LENDER_LABELS[k]);
}

export function formatTin(tin: string, kind: 'ssn' | 'ein'): string {
  const d = String(tin ?? '').replace(/\D/g, '');
  if (d.length !== 9) return tin;
  return kind === 'ssn' ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : `${d.slice(0, 2)}-${d.slice(2)}`;
}

export const maskedSsn = (last4: string | null) => (last4 ? `***-**-${last4}` : '');

export type TaxFormStatus = 'draft' | 'approved' | 'sent' | 'void' | 'superseded';

export type TaxForm = {
  id: number;
  tax_year: number;
  loan_id: number;
  borrower_id: number;
  status: TaxFormStatus;
  corrected: boolean;
  corrects_id: number | null;
  box1_interest: number;
  box2_principal: number;
  box3_origination: string | null;
  box4_refund: number;
  box5_mip: number;
  box6_points: number;
  box7_same_address: boolean;
  box8_property: string | null;
  box9_properties: number | null;
  box10_other: string | null;
  box11_acquisition: string | null;
  account_number: string | null;
  borrower_name: string;
  borrower_name2: string | null;
  borrower_street: string | null;
  borrower_city: string | null;
  borrower_state: string | null;
  borrower_zip: string | null;
  borrower_email: string | null;
  borrower_tin_last4: string | null;
  lender: Lender;
  created_by: string | null;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  sent_by: string | null;
  sent_at: string | null;
  sent_to: string | null;
  mailed_at: string | null;
  mailed_by: string | null;
  viewed_at: string | null;
  downloaded_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  access_expires_at: string | null;
  failed_attempts: number;
  // Live borrower state (not snapshotted)
  consent_at: string | null;
  consent_withdrawn_at: string | null;
};

/** Has the borrower agreed to electronic delivery (and not withdrawn since)? */
export const hasConsent = (f: Pick<TaxForm, 'consent_at' | 'consent_withdrawn_at'>) =>
  !!f.consent_at && (!f.consent_withdrawn_at || f.consent_withdrawn_at < f.consent_at);

export type Candidate = {
  loan_id: number;
  loan_number: string;
  borrower_id: number;
  borrower: string;
  borrower_type: 'individual' | 'company';
  interest: number;
  eligible: boolean;
  reason: string;
  form_id: number | null;
  form_status: TaxFormStatus | null;
};

export type BoxEdits = {
  box1_interest: number; box2_principal: number; box3_origination: string | null; box4_refund: number;
  box5_mip: number; box6_points: number; box7_same_address: boolean; box8_property: string | null;
  box9_properties: number | null; box10_other: string | null; box11_acquisition: string | null;
};

export const BOX_LABELS: Record<keyof BoxEdits, string> = {
  box1_interest: 'Box 1 Mortgage interest', box2_principal: 'Box 2 Outstanding principal',
  box3_origination: 'Box 3 Origination date', box4_refund: 'Box 4 Refund of overpaid interest',
  box5_mip: 'Box 5 Mortgage insurance premiums', box6_points: 'Box 6 Points paid',
  box7_same_address: 'Box 7 Property address same as borrower', box8_property: 'Box 8 Property address',
  box9_properties: 'Box 9 Number of properties', box10_other: 'Box 10 Other', box11_acquisition: 'Box 11 Acquisition date',
};

/** Problems that block approval, and warnings the reviewer should look at. */
export function reviewChecks(f: TaxForm): { blocking: string[]; warnings: string[] } {
  const blocking: string[] = [];
  const warnings: string[] = [];
  const missing = missingLenderFields(f.lender);
  if (missing.length) blocking.push(`Lender details missing on this form: ${missing.join(', ')}. Save them on the Form 1098 page, then recalculate.`);
  if (!f.borrower_street || !f.borrower_city || !f.borrower_zip) blocking.push('Borrower mailing address is incomplete.');
  if (f.box1_interest <= 0) blocking.push('Box 1 interest is zero.');
  if (!f.borrower_tin_last4) warnings.push("No SSN on file. The IRS copy needs the borrower's TIN.");
  if (!f.borrower_email) warnings.push('No borrower email, so this form must be printed and mailed.');
  if (f.box1_interest < TAX_THRESHOLD) warnings.push(`Box 1 is under $${TAX_THRESHOLD}. A form isn't required, but you may still send one.`);
  if (!f.box3_origination) warnings.push('Origination date (box 3) is blank.');
  if (!f.box7_same_address && !f.box8_property) warnings.push('Box 8 (property address) is blank.');
  return { blocking, warnings };
}
