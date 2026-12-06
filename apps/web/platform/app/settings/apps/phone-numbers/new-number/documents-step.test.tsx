import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  RegistrationDocument,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

interface RemoveOptions {
  onError?: () => void;
}

const mocks = vi.hoisted(() => ({
  documents: vi.fn(),
  upload: vi.fn(),
  uploadPending: { value: false },
  remove: vi.fn(),
  removePending: { value: false },
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: mocks.toastError } }));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegistrationDocuments: (identityId: string | null, addressId: string | null) =>
    mocks.documents(identityId, addressId),
  useUploadRegistrationDocument: () => ({ mutateAsync: mocks.upload, isPending: mocks.uploadPending.value }),
  useDeleteRegistrationDocument: () => ({ mutate: mocks.remove, isPending: mocks.removePending.value }),
}));

import { DocumentsStep, type DocumentsStepProps } from './documents-step';

const t = en.settings.phoneNumbers.newNumber.documents;

const IDENTITY_PROOFS = [
  { id: 'pt_passport', name: 'Passport' },
  { id: 'pt_idcard', name: 'ID card' },
];
const ADDRESS_PROOFS = [{ id: 'ap_bill', name: 'Utility bill' }];

function requirement(overrides: Partial<RegistrationRequirement> = {}): RegistrationRequirement {
  return {
    id: 'req_1',
    numberType: 'local',
    identityType: 'any',
    personalAreaLevel: 'world_wide',
    businessAreaLevel: 'world_wide',
    addressAreaLevel: 'world_wide',
    personalMandatoryFields: [],
    businessMandatoryFields: [],
    personalProofQty: 0,
    businessProofQty: 0,
    addressProofQty: 0,
    personalProofTypes: [],
    businessProofTypes: [],
    addressProofTypes: [],
    personalSupportingDocument: null,
    businessSupportingDocument: null,
    personalOnetimeDocument: null,
    businessOnetimeDocument: null,
    serviceDescriptionRequired: false,
    restrictionMessage: null,
    countryCode: 'NL',
    ...overrides,
  };
}

function doc(overrides: Partial<RegistrationDocument> = {}): RegistrationDocument {
  return {
    id: 'doc_1',
    kind: 'proof',
    identityId: 'idn_1',
    addressId: null,
    documentTypeId: 'pt_passport',
    documentTypeName: 'Passport',
    fileName: 'passport.pdf',
    expiresAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

/** What the server keeps: the documents of the identity (first argument) or of the address (second). */
function serveDocuments(identityDocs: RegistrationDocument[], addressDocs: RegistrationDocument[] = []) {
  mocks.documents.mockImplementation((identityId: string | null, addressId: string | null) => ({
    data: identityId ? identityDocs : addressId ? addressDocs : undefined,
    isLoading: false,
  }));
}

function renderStep(props: Partial<DocumentsStepProps> = {}) {
  render(
    <DocumentsStep
      requirement={requirement()}
      identityType="personal"
      identityId="idn_1"
      addressId="adr_1"
      {...props}
    />,
  );
}

const IDENTITY_NEEDS = { personalProofQty: 2, personalProofTypes: IDENTITY_PROOFS };
const ALL_NEEDS = {
  ...IDENTITY_NEEDS,
  addressProofQty: 1,
  addressProofTypes: ADDRESS_PROOFS,
  personalSupportingDocument: { templateId: 'tpl_s', name: 'Declaration', url: 'https://example.com/declaration.pdf' },
  personalOnetimeDocument: { templateId: 'tpl_o', name: 'Order form', url: null },
};

function slot(title: string): HTMLElement {
  return screen.getByRole('region', { name: title });
}

function fileInput(section: HTMLElement): HTMLInputElement {
  const input = section.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('This slot has no file input');
  return input;
}

const pdf = () => new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' });

describe('DocumentsStep', () => {
  // jsdom has no pointer capture, which Radix Select reads when it opens.
  beforeAll(() => {
    Object.assign(Element.prototype, {
      hasPointerCapture: () => false,
      setPointerCapture: () => undefined,
      releasePointerCapture: () => undefined,
    });
  });

  beforeEach(() => {
    for (const mock of [mocks.documents, mocks.upload, mocks.remove, mocks.toastError]) mock.mockReset();
    mocks.uploadPending.value = false;
    mocks.removePending.value = false;
    serveDocuments([]);
    mocks.upload.mockResolvedValue(doc());
  });

  it('shows a spinner while the documents load', () => {
    mocks.documents.mockReturnValue({ data: undefined, isLoading: true });
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    expect(screen.queryByText(t.title)).not.toBeInTheDocument();
  });

  it('reads the documents of the identity and of the address', () => {
    renderStep();
    expect(mocks.documents).toHaveBeenCalledWith('idn_1', null);
    expect(mocks.documents).toHaveBeenCalledWith(null, 'adr_1');
  });

  it('shows only the slots the requirement asks for', () => {
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    expect(screen.getByText(t.title)).toBeInTheDocument();
    expect(screen.getByText(t.encryptNote)).toBeInTheDocument();
    expect(slot(t.identityTitle)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: t.addressTitle })).not.toBeInTheDocument();
    expect(screen.queryByText(t.complete)).not.toBeInTheDocument();
    expect(within(slot(t.identityTitle)).getByText('0 of 2 uploaded')).toBeInTheDocument();
  });

  it('asks the business proofs of a business identity', () => {
    renderStep({
      identityType: 'business',
      requirement: requirement({ businessProofQty: 1, businessProofTypes: [{ id: 'bt_kvk', name: 'Chamber extract' }] }),
    });
    expect(within(slot(t.identityTitle)).getByText('Chamber extract')).toBeInTheDocument();
    expect(within(slot(t.identityTitle)).getByText('0 of 1 uploaded')).toBeInTheDocument();
  });

  it('lets the person choose between several proof types and uploads with the chosen one', async () => {
    const user = userEvent.setup();
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);

    expect(within(section).getByText('Accepted: Passport, ID card')).toBeInTheDocument();
    await user.click(within(section).getByRole('combobox', { name: t.proofType }));
    await user.click(await screen.findByRole('option', { name: 'ID card' }));
    await user.upload(fileInput(section), pdf());

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    expect(mocks.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'proof',
        documentTypeId: 'pt_idcard',
        documentTypeName: 'ID card',
        onetime: false,
        identityId: 'idn_1',
      }),
    );
    expect(mocks.upload.mock.calls[0]?.[0]).toHaveProperty('file.name', 'scan.pdf');
  });

  it('uploads with the first proof type when there is only one, shown as plain text', async () => {
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ addressProofQty: 1, addressProofTypes: ADDRESS_PROOFS }) });
    const section = slot(t.addressTitle);

    expect(within(section).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(section).getAllByText('Utility bill')).not.toHaveLength(0);
    await user.upload(fileInput(section), pdf());

    await waitFor(() =>
      expect(mocks.upload).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'proof', documentTypeId: 'ap_bill', addressId: 'adr_1' }),
      ),
    );
    // An address proof belongs to the address, not to the identity.
    expect(mocks.upload.mock.calls[0]?.[0]).not.toHaveProperty('identityId');
  });

  it('lists what is uploaded and counts it against the quantity', () => {
    serveDocuments([doc({ id: 'doc_a', fileName: 'passport.pdf' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);
    expect(within(section).getByText('passport.pdf')).toBeInTheDocument();
    expect(within(section).getByText('1 of 2 uploaded')).toBeInTheDocument();
    // A slot with room left still takes another file.
    expect(fileInput(section)).toBeInTheDocument();
  });

  it('hides the drop zone of a full slot', () => {
    serveDocuments([doc({ id: 'doc_a', fileName: 'a.pdf' }), doc({ id: 'doc_b', fileName: 'b.pdf' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);
    expect(within(section).getByText('2 of 2 uploaded')).toBeInTheDocument();
    expect(section.querySelector('input[type="file"]')).toBeNull();
  });

  it('does not count a document that has expired', () => {
    serveDocuments([doc({ id: 'doc_old', fileName: 'old.pdf', expiresAt: '2020-01-01T00:00:00Z' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);
    expect(within(section).queryByText('old.pdf')).not.toBeInTheDocument();
    expect(within(section).getByText('0 of 2 uploaded')).toBeInTheDocument();
  });

  it('shows the complete banner once everything asked for is uploaded', () => {
    serveDocuments([doc({ id: 'doc_a', fileName: 'a.pdf' }), doc({ id: 'doc_b', fileName: 'b.pdf' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    expect(screen.getByText(t.complete)).toBeInTheDocument();
  });

  it('does not show the complete banner while a document is missing', () => {
    serveDocuments([doc({ id: 'doc_a' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    expect(screen.queryByText(t.complete)).not.toBeInTheDocument();
  });

  it('removes a document', async () => {
    serveDocuments([doc({ id: 'doc_a', fileName: 'passport.pdf' })]);
    const user = userEvent.setup();
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    await user.click(screen.getByRole('button', { name: `${t.remove}: passport.pdf` }));
    expect(mocks.remove).toHaveBeenCalledWith('doc_a', expect.any(Object));
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('tells the person when a document cannot be removed', async () => {
    serveDocuments([doc({ id: 'doc_a', fileName: 'passport.pdf' })]);
    mocks.remove.mockImplementation((_id: string, options: RemoveOptions) => options.onError?.());
    const user = userEvent.setup();
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    await user.click(screen.getByRole('button', { name: `${t.remove}: passport.pdf` }));
    expect(mocks.toastError).toHaveBeenCalledWith(t.removeFailed);
  });

  it('shows the document type next to an uploaded file only when it has one', () => {
    serveDocuments([
      doc({ id: 'doc_a', fileName: 'a.pdf', documentTypeName: 'Passport' }),
      doc({ id: 'doc_b', fileName: 'b.pdf', documentTypeName: null }),
    ]);
    renderStep({ requirement: requirement({ ...IDENTITY_NEEDS, personalProofQty: 3 }) });
    const items = within(slot(t.identityTitle)).getAllByRole('listitem');
    expect(within(items[0] as HTMLElement).getByText('Passport')).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).queryByText('Passport')).not.toBeInTheDocument();
  });

  it('disables removing while a removal is running', () => {
    mocks.removePending.value = true;
    serveDocuments([doc({ id: 'doc_a', fileName: 'passport.pdf' })]);
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    expect(screen.getByRole('button', { name: `${t.remove}: passport.pdf` })).toBeDisabled();
  });

  it('tells the person when an upload fails and clears the message on the next try', async () => {
    mocks.upload.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);

    await user.upload(fileInput(section), pdf());
    expect(await within(section).findByRole('alert')).toHaveTextContent(t.uploadFailed);

    await user.upload(fileInput(section), pdf());
    await waitFor(() => expect(within(section).queryByRole('alert')).not.toBeInTheDocument());
    expect(mocks.upload).toHaveBeenCalledTimes(2);
  });

  it('rejects a file that is not a PDF or an image', async () => {
    const user = userEvent.setup({ applyAccept: false });
    renderStep({ requirement: requirement(IDENTITY_NEEDS) });
    const section = slot(t.identityTitle);

    await user.upload(fileInput(section), new File(['text'], 'notes.txt', { type: 'text/plain' }));
    expect(await within(section).findByRole('alert')).toHaveTextContent(t.rejected);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it('shows progress while a file is encrypted and uploaded, and locks the other slots', async () => {
    mocks.uploadPending.value = true;
    mocks.upload.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderStep({ requirement: requirement({ ...IDENTITY_NEEDS, addressProofQty: 1, addressProofTypes: ADDRESS_PROOFS }) });

    await user.upload(fileInput(slot(t.identityTitle)), pdf());

    expect(await within(slot(t.identityTitle)).findByRole('status')).toHaveTextContent(t.uploading);
    expect(fileInput(slot(t.addressTitle))).toBeDisabled();
  });

  it('cannot take a file for a proof with no document type to choose', () => {
    renderStep({ requirement: requirement({ personalProofQty: 1, personalProofTypes: [] }) });
    const section = slot(t.identityTitle);
    expect(within(section).queryByText(t.proofType)).not.toBeInTheDocument();
    expect(fileInput(section)).toBeDisabled();
  });

  describe('supporting documents', () => {
    it('links to the template to download and uploads against its id', async () => {
      const user = userEvent.setup();
      renderStep({ requirement: requirement(ALL_NEEDS) });
      const section = slot(`${t.supportingTitle}: Declaration`);

      expect(within(section).getByText(t.templateHint)).toBeInTheDocument();
      const link = within(section).getByRole('link', { name: `${t.downloadTemplate}: Declaration` });
      expect(link).toHaveAttribute('href', 'https://example.com/declaration.pdf');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(within(section).getByText('0 of 1 uploaded')).toBeInTheDocument();

      await user.upload(fileInput(section), pdf());
      await waitFor(() =>
        expect(mocks.upload).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'supporting_document',
            documentTypeId: 'tpl_s',
            documentTypeName: 'Declaration',
            onetime: false,
            identityId: 'idn_1',
          }),
        ),
      );
    });

    it('names the template when the carrier gives no link, and marks the form for this order as one-time', async () => {
      const user = userEvent.setup();
      renderStep({ requirement: requirement(ALL_NEEDS) });
      const section = slot(`${t.onetimeTitle}: Order form`);

      expect(within(section).queryByRole('link')).not.toBeInTheDocument();
      expect(within(section).getByText('Order form')).toBeInTheDocument();

      await user.upload(fileInput(section), pdf());
      await waitFor(() =>
        expect(mocks.upload).toHaveBeenCalledWith(
          expect.objectContaining({ kind: 'supporting_document', documentTypeId: 'tpl_o', onetime: true }),
        ),
      );
    });

    it('counts a template document by its template and ignores proofs and expired forms', () => {
      serveDocuments([
        doc({ id: 'doc_s', kind: 'supporting_document', documentTypeId: 'tpl_s', fileName: 'declaration.pdf' }),
        doc({ id: 'doc_o', kind: 'supporting_document', documentTypeId: 'tpl_o', fileName: 'order.pdf', expiresAt: '2020-01-01T00:00:00Z' }),
        doc({ id: 'doc_p', kind: 'proof', fileName: 'passport.pdf' }),
      ]);
      renderStep({ requirement: requirement(ALL_NEEDS) });

      const supporting = slot(`${t.supportingTitle}: Declaration`);
      expect(within(supporting).getByText('declaration.pdf')).toBeInTheDocument();
      expect(within(supporting).getByText('1 of 1 uploaded')).toBeInTheDocument();
      expect(supporting.querySelector('input[type="file"]')).toBeNull();

      const onetime = slot(`${t.onetimeTitle}: Order form`);
      expect(within(onetime).queryByText('order.pdf')).not.toBeInTheDocument();
      expect(within(onetime).getByText('0 of 1 uploaded')).toBeInTheDocument();
      expect(screen.queryByText(t.complete)).not.toBeInTheDocument();
    });

    it('shows every slot together and the complete banner when all of them are full', () => {
      serveDocuments(
        [
          doc({ id: 'doc_1', fileName: 'p1.pdf' }),
          doc({ id: 'doc_2', fileName: 'p2.pdf' }),
          doc({ id: 'doc_s', kind: 'supporting_document', documentTypeId: 'tpl_s', fileName: 'declaration.pdf' }),
          doc({ id: 'doc_o', kind: 'supporting_document', documentTypeId: 'tpl_o', fileName: 'order.pdf' }),
        ],
        [doc({ id: 'doc_3', identityId: null, addressId: 'adr_1', documentTypeId: 'ap_bill', fileName: 'bill.pdf' })],
      );
      renderStep({ requirement: requirement(ALL_NEEDS) });
      expect(screen.getAllByRole('region')).toHaveLength(4);
      expect(screen.getByText('bill.pdf')).toBeInTheDocument();
      expect(screen.getByText(t.complete)).toBeInTheDocument();
    });
  });

  it('lists the problems the carrier found for this step', () => {
    renderStep({ problems: [{ field: 'proofs', message: 'The passport is unreadable' }] });
    expect(screen.getByText(en.settings.phoneNumbers.newNumber.check.problemsHere)).toBeInTheDocument();
    expect(screen.getByText('The passport is unreadable')).toBeInTheDocument();
  });
});
