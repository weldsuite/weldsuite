/** Who a project is billed to and at what rate, as its settings form holds it. */
export interface BillingForm {
  customerId: string | null;
  isBillable: boolean;
  /** Per hour; empty when the rate comes from the entry or the team member. */
  hourlyRate: string;
}

/** Up to 8 digits and two decimals (`numeric(10,2)`), with a point or a comma. */
const RATE = /^\d{1,8}([.,]\d{1,2})?$/;

export function rateIsInvalid(text: string): boolean {
  return text.trim() !== '' && !RATE.test(text.trim());
}

/**
 * The PATCH of the form. A changed customer also clears `counterpartyId`,
 * which older projects use and which would win over the new one.
 */
export function billingUpdate(form: BillingForm, storedCustomerId: string | null) {
  const rate = form.hourlyRate.trim().replace(',', '.');
  return {
    isBillable: form.isBillable,
    hourlyRate: rate === '' ? null : rate,
    ...(form.customerId === storedCustomerId ? {} : { customerId: form.customerId, counterpartyId: null }),
  };
}
