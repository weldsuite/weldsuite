/**
 * WeldBooks Peppol client (Rust only: edition feature `books-peppol`): the
 * entity's registration on the network (`/api/peppol`) and sending an invoice
 * or credit note as an e-invoice (`/api/invoices/:id/peppol`). Shapes mirror
 * `rust/modules/books-purchases/src/peppol/*` and
 * `rust/modules/books-sales/src/delivery/peppol.rs`.
 */
import { weldbooksApi } from '../weldbooks-client';

const BASE = '/peppol';

/** A detail of the company that has to be filled in before it can join. */
export type PeppolMissing = 'name' | 'registration_number' | 'address' | 'email' | (string & {});

export interface PeppolRegistration {
  /** `scheme:value`, such as `0106:12345678`. */
  participantId: string;
  status: 'pending' | 'active' | 'failed' | (string & {});
  /** A code the platform words, or the access point's own reason. */
  error: string | null;
  registeredAt: string | null;
  receivedCheckedAt: string | null;
}

export interface PeppolSettings {
  /** The invoice's PDF travels inside the e-invoice. */
  attachPdf: boolean;
  /** A received e-invoice becomes a draft bill. */
  draftBills: boolean;
}

export interface PeppolState {
  entityId: string;
  /** The install has an account at an access point. */
  configured: boolean;
  /** Nothing leaves for the real network. */
  sandbox: boolean;
  /** Companies of this entity's country can join. */
  available: boolean;
  companyName: string | null;
  /** The id the company joins with. */
  participantId: string | null;
  missing: PeppolMissing[];
  registration: PeppolRegistration | null;
  settings: PeppolSettings;
}

export interface PeppolReceiver {
  id: string;
  registered: boolean;
  invoices: boolean;
  creditNotes: boolean;
  /** The name in the network's directory. */
  name: string | null;
}

export interface PeppolMessage {
  id: string;
  createdAt: string;
  direction: 'in' | 'out';
  documentType: 'invoice' | 'credit_note';
  documentNumber: string | null;
  invoiceId: string | null;
  billId: string | null;
  documentId: string | null;
  senderId: string | null;
  receiverId: string | null;
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'received' | (string & {});
  error: string | null;
  completedAt: string | null;
}

export interface InvoicePeppol {
  configured: boolean;
  registration: Pick<PeppolRegistration, 'participantId' | 'status'> | null;
  receiver: PeppolReceiver | null;
  /** The network could not be asked just now. */
  lookupFailed: boolean;
  /** What an e-invoice of this invoice still lacks. */
  problems: string[];
  canSend: boolean;
  /** Newest first. */
  messages: PeppolMessage[];
}

interface DataEnvelope<T> {
  data: T;
}

export const peppolApi = {
  get: () => weldbooksApi.get<DataEnvelope<PeppolState>>(BASE),
  register: () => weldbooksApi.post<DataEnvelope<PeppolState>>(`${BASE}/registration`, { authorized: true }),
  leave: () => weldbooksApi.delete<DataEnvelope<PeppolState>>(`${BASE}/registration`),
  updateSettings: (patch: Partial<PeppolSettings>) => weldbooksApi.patch<DataEnvelope<PeppolState>>(`${BASE}/settings`, patch),
  checkInbox: () => weldbooksApi.post<DataEnvelope<{ received: number }>>(`${BASE}/inbox/check`, {}),
  invoice: (id: string) => weldbooksApi.get<DataEnvelope<InvoicePeppol>>(`/invoices/${encodeURIComponent(id)}/peppol`),
  sendInvoice: (id: string) =>
    weldbooksApi.post<DataEnvelope<{ peppol: PeppolMessage }>>(`/invoices/${encodeURIComponent(id)}/peppol`, {}),
};
