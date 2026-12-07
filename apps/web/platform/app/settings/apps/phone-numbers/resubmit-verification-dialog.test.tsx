import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  RegistrationCheck,
  RegistrationProblem,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';
import type { VoipPhoneNumber } from '@/lib/api/domains/call-intelligence';

interface MutateOptions {
  onSuccess?: () => void;
  onError?: (error: Error) => void;
}

const mocks = vi.hoisted(() => ({
  requirement: vi.fn(),
  identities: vi.fn(),
  mutate: vi.fn(),
  resubmitPending: { value: false },
  parseIncomplete: vi.fn(),
  documents: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useRegistrationRequirement: (id: string | null) => mocks.requirement(id),
  useRegistrationIdentities: () => mocks.identities(),
  useResubmitVerification: () => ({ mutate: mocks.mutate, isPending: mocks.resubmitPending.value }),
  parseRegistrationIncomplete: (error: unknown) => mocks.parseIncomplete(error),
}));
vi.mock('./new-number/use-document-progress', () => ({
  useDocumentProgress: (...args: unknown[]) => mocks.documents(...args),
}));
// The steps have their own tests: the stub shows what the dialog gave the body and lets a test drive its callbacks.
vi.mock('./new-number/registration-flow', async () => {
  const actual = await vi.importActual<typeof import('./new-number/registration-flow')>('./new-number/registration-flow');
  return {
    ...actual,
    RegistrationStepBody: (props: {
      step: string;
      selection: { identityId: string | null; identityType: string | null; addressId: string | null };
      check: RegistrationCheck | null;
      problems: readonly RegistrationProblem[];
      onSelectionChange: (selection: { identityId: string | null; identityType: 'personal' | null; addressId: string | null }) => void;
      onCheckChange: (check: RegistrationCheck | null) => void;
      onFix: (step: 'address') => void;
    }) => (
      <div data-testid="step-body">
        <span data-testid="step-name">{props.step}</span>
        <span data-testid="selection">
          {`${props.selection.identityId ?? 'none'}/${props.selection.identityType ?? 'none'}/${props.selection.addressId ?? 'none'}`}
        </span>
        <span data-testid="check">{props.check ? String(props.check.ok) : 'none'}</span>
        <span data-testid="problems">{props.problems.map((p) => p.message).join('|')}</span>
        <button type="button" onClick={() => props.onCheckChange({ ok: true })}>
          pass the check
        </button>
        <button
          type="button"
          onClick={() => props.onSelectionChange({ ...props.selection, identityType: 'personal' })}
        >
          keep the selection
        </button>
        <button
          type="button"
          onClick={() => props.onSelectionChange({ identityId: 'idn_1', identityType: 'personal', addressId: 'adr_other' })}
        >
          pick another address
        </button>
        <button
          type="button"
          onClick={() => props.onSelectionChange({ identityId: null, identityType: null, addressId: null })}
        >
          clear the selection
        </button>
        <button type="button" onClick={() => props.onFix('address')}>
          fix the address
        </button>
      </div>
    ),
  };
});

import { ResubmitVerificationDialog } from './resubmit-verification-dialog';

const t = en.settings.phoneNumbers;
const tn = t.newNumber;

function requirement(overrides: Partial<RegistrationRequirement> = {}): RegistrationRequirement {
  return {
    id: 'req_1',
    numberType: 'local',
    identityType: 'personal',
    personalAreaLevel: 'world_wide',
    businessAreaLevel: null,
    addressAreaLevel: 'world_wide',
    personalMandatoryFields: [],
    businessMandatoryFields: [],
    personalProofQty: 1,
    businessProofQty: 0,
    addressProofQty: 0,
    personalProofTypes: [{ id: 'pt_1', name: 'Passport' }],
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

function phone(overrides: Partial<VoipPhoneNumber> = {}): VoipPhoneNumber {
  return {
    id: 'num_1',
    provider: 'didww',
    phoneNumber: '+31201234567',
    countryCode: 'NL',
    status: 'pending',
    providerRequirementId: 'req_1',
    registrationIdentityId: 'idn_1',
    registrationAddressId: 'adr_1',
    verificationStatus: 'rejected',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function renderDialog(number: VoipPhoneNumber | null = phone()) {
  const onOpenChange = vi.fn();
  render(<ResubmitVerificationDialog phone={number} displayNumber="+31 20 123 4567" onOpenChange={onOpenChange} />);
  return { onOpenChange };
}

const stepName = () => screen.getByTestId('step-name').textContent;

/** Continue through identity, address and documents to the check step. */
async function goToCheck(user: ReturnType<typeof userEvent.setup>) {
  for (let i = 0; i < 3; i += 1) await user.click(screen.getByRole('button', { name: tn.nav.continue }));
}

describe('ResubmitVerificationDialog', () => {
  beforeEach(() => {
    for (const mock of [mocks.requirement, mocks.identities, mocks.mutate, mocks.parseIncomplete, mocks.documents, mocks.toastSuccess, mocks.toastError]) {
      mock.mockReset();
    }
    mocks.resubmitPending.value = false;
    mocks.requirement.mockReturnValue({ data: requirement(), isLoading: false, isError: false });
    mocks.identities.mockReturnValue({
      data: [{ id: 'idn_1', identityType: 'personal', firstName: 'Ada', lastName: 'Lovelace', companyName: null, countryCode: 'NL', createdAt: '' }],
    });
    mocks.documents.mockReturnValue({ complete: true, progress: { onetime: null } });
    mocks.parseIncomplete.mockReturnValue(null);
  });

  it('renders nothing while no number is being fixed', () => {
    renderDialog(null);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens with the number in the title and the description', () => {
    renderDialog();
    expect(screen.getByRole('dialog', { name: 'Fix the registration of +31 20 123 4567' })).toBeInTheDocument();
    expect(screen.getByText(t.resubmit.description)).toBeInTheDocument();
  });

  it('says so when the number has no registration to fix', () => {
    renderDialog(phone({ providerRequirementId: null }));
    expect(screen.getByText(t.resubmit.noRequirement)).toBeInTheDocument();
    expect(screen.queryByTestId('step-body')).not.toBeInTheDocument();
    expect(mocks.requirement).toHaveBeenCalledWith(null);
  });

  it('loads the requirement of the number', () => {
    renderDialog();
    expect(mocks.requirement).toHaveBeenCalledWith('req_1');
  });

  it('shows a spinner while the requirement loads', () => {
    mocks.requirement.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderDialog();
    expect(screen.queryByTestId('step-body')).not.toBeInTheDocument();
    expect(screen.queryByText(t.resubmit.loadFailed)).not.toBeInTheDocument();
  });

  it('says when the requirement cannot be loaded', () => {
    mocks.requirement.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderDialog();
    expect(screen.getByText(t.resubmit.loadFailed)).toBeInTheDocument();
    expect(screen.queryByTestId('step-body')).not.toBeInTheDocument();
  });

  it('says when the requirement is missing without an error', () => {
    mocks.requirement.mockReturnValue({ data: undefined, isLoading: false, isError: false });
    renderDialog();
    expect(screen.getByText(t.resubmit.loadFailed)).toBeInTheDocument();
  });

  describe('the rejection banner', () => {
    it('lists the carrier reasons and its comment', () => {
      renderDialog(phone({ verificationRejectReasons: ['Photo is blurry', 'Name mismatch'], verificationRejectComment: 'Send a clearer scan' }));
      expect(screen.getByText(t.status.rejected)).toBeInTheDocument();
      expect(screen.getByText(t.status.rejectReasons)).toBeInTheDocument();
      expect(screen.getByText('Photo is blurry')).toBeInTheDocument();
      expect(screen.getByText('Name mismatch')).toBeInTheDocument();
      expect(screen.getByText('Send a clearer scan')).toBeInTheDocument();
      expect(screen.getByText(`${t.status.rejectComment}:`)).toBeInTheDocument();
    });

    it('shows only the comment when there are no reasons', () => {
      renderDialog(phone({ verificationRejectReasons: [], verificationRejectComment: 'Please resend' }));
      expect(screen.getByText('Please resend')).toBeInTheDocument();
      expect(screen.queryByText(t.status.rejectReasons)).not.toBeInTheDocument();
    });

    it('shows only the reasons when there is no comment', () => {
      renderDialog(phone({ verificationRejectReasons: ['Photo is blurry'], verificationRejectComment: null }));
      expect(screen.getByText('Photo is blurry')).toBeInTheDocument();
      expect(screen.queryByText(`${t.status.rejectComment}:`)).not.toBeInTheDocument();
    });

    it('shows no banner for a number that was never rejected', () => {
      renderDialog(phone({ verificationStatus: null, verificationRejectReasons: null, verificationRejectComment: null }));
      expect(screen.queryByText(t.status.rejected)).not.toBeInTheDocument();
    });
  });

  describe('moving through the steps', () => {
    it('starts at the identity with the registration as it stands', () => {
      renderDialog();
      expect(stepName()).toBe('identity');
      expect(screen.getByTestId('selection')).toHaveTextContent('idn_1/personal/adr_1');
      expect(screen.getByRole('navigation', { name: tn.steps.label })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: tn.nav.back })).toBeDisabled();
    });

    it('asks the document progress for the same selection', () => {
      renderDialog();
      expect(mocks.documents).toHaveBeenCalledWith(expect.objectContaining({ id: 'req_1' }), 'personal', 'idn_1', 'adr_1');
    });

    it('leaves the identity type open when the identity is not in the list', () => {
      mocks.identities.mockReturnValue({ data: [] });
      renderDialog();
      expect(screen.getByTestId('selection')).toHaveTextContent('idn_1/none/adr_1');
    });

    it('does not look an identity type up when there is no identity', () => {
      renderDialog(phone({ registrationIdentityId: null, registrationAddressId: null }));
      expect(screen.getByTestId('selection')).toHaveTextContent('none/none/none');
      expect(screen.getByRole('button', { name: tn.nav.continue })).toBeDisabled();
    });

    it('goes forward and back through identity, address, documents and check', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('address');
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('documents');
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('check');
      await user.click(screen.getByRole('button', { name: tn.nav.back }));
      expect(stepName()).toBe('documents');
    });

    it('holds the person at the documents step until they are in', async () => {
      mocks.documents.mockReturnValue({ complete: false, progress: { onetime: null } });
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('documents');
      expect(screen.getByRole('button', { name: tn.nav.continue })).toBeDisabled();
    });

    it('skips the documents step when the requirement asks for none', async () => {
      mocks.requirement.mockReturnValue({ data: requirement({ personalProofQty: 0, personalProofTypes: [] }), isLoading: false, isError: false });
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('check');
    });

    it('goes back to a finished step from the step indicator', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(tn.steps.identity) }));
      expect(stepName()).toBe('identity');
    });

    it('sends the person to the step a fix belongs to', async () => {
      const user = userEvent.setup();
      renderDialog();
      await user.click(screen.getByRole('button', { name: 'fix the address' }));
      expect(stepName()).toBe('address');
    });

    it('discards a passed check when the person comes back to the check step', async () => {
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      expect(screen.getByTestId('check')).toHaveTextContent('true');

      await user.click(screen.getByRole('button', { name: tn.nav.back }));
      await user.click(screen.getByRole('button', { name: tn.nav.continue }));
      expect(stepName()).toBe('check');
      expect(screen.getByTestId('check')).toHaveTextContent('none');
    });

    it('discards a passed check when another identity or address is chosen, but not for the same ones', async () => {
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));

      await user.click(screen.getByRole('button', { name: 'keep the selection' }));
      expect(screen.getByTestId('check')).toHaveTextContent('true');

      await user.click(screen.getByRole('button', { name: 'pick another address' }));
      expect(screen.getByTestId('check')).toHaveTextContent('none');
      expect(screen.getByTestId('selection')).toHaveTextContent('idn_1/personal/adr_other');
    });
  });

  describe('submitting', () => {
    it('offers the resubmit button only at the last step, and only after a passed check', async () => {
      const user = userEvent.setup();
      renderDialog();
      expect(screen.queryByRole('button', { name: t.resubmit.submit })).not.toBeInTheDocument();

      await goToCheck(user);
      expect(screen.queryByRole('button', { name: tn.nav.continue })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: t.resubmit.submit })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      expect(screen.getByRole('button', { name: t.resubmit.submit })).toBeEnabled();
    });

    it('sends the identity and address, then confirms and closes', async () => {
      mocks.mutate.mockImplementation((_variables: unknown, options: MutateOptions) => options.onSuccess?.());
      const user = userEvent.setup();
      const { onOpenChange } = renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      await user.click(screen.getByRole('button', { name: t.resubmit.submit }));

      expect(mocks.mutate).toHaveBeenCalledWith(
        { id: 'num_1', input: { identityId: 'idn_1', addressId: 'adr_1' } },
        expect.any(Object),
      );
      expect(mocks.toastSuccess).toHaveBeenCalledWith(t.resubmit.submitted);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('sends the one-time document that is uploaded', async () => {
      mocks.documents.mockReturnValue({ complete: true, progress: { onetime: { id: 'doc_once' } } });
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      await user.click(screen.getByRole('button', { name: t.resubmit.submit }));
      expect(mocks.mutate).toHaveBeenCalledWith(
        { id: 'num_1', input: { identityId: 'idn_1', addressId: 'adr_1', onetimeDocumentId: 'doc_once' } },
        expect.any(Object),
      );
    });

    it('does not send anything without an identity and an address', async () => {
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'clear the selection' }));
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      await user.click(screen.getByRole('button', { name: t.resubmit.submit }));
      expect(mocks.mutate).not.toHaveBeenCalled();
    });

    it('shows that it is sending', async () => {
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      mocks.resubmitPending.value = true;
      // Any state change renders the dialog again with the hook now pending.
      await user.click(screen.getByRole('button', { name: 'keep the selection' }));
      expect(screen.getByRole('button', { name: t.resubmit.submitting })).toBeDisabled();
    });

    it('asks for the service description when the requirement needs it, and sends it trimmed', async () => {
      mocks.requirement.mockReturnValue({ data: requirement({ serviceDescriptionRequired: true }), isLoading: false, isError: false });
      const user = userEvent.setup();
      renderDialog();
      // Only the last step asks.
      expect(screen.queryByLabelText(tn.confirm.serviceDescriptionLabel)).not.toBeInTheDocument();

      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      expect(screen.getByText(tn.confirm.serviceDescriptionHint)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: t.resubmit.submit })).toBeDisabled();

      await user.type(screen.getByLabelText(tn.confirm.serviceDescriptionLabel), '  Support line  ');
      expect(screen.getByRole('button', { name: t.resubmit.submit })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: t.resubmit.submit }));
      expect(mocks.mutate).toHaveBeenCalledWith(
        { id: 'num_1', input: { identityId: 'idn_1', addressId: 'adr_1', serviceDescription: 'Support line' } },
        expect.any(Object),
      );
    });

    it('does not accept a description of blanks', async () => {
      mocks.requirement.mockReturnValue({ data: requirement({ serviceDescriptionRequired: true }), isLoading: false, isError: false });
      const user = userEvent.setup();
      renderDialog();
      await goToCheck(user);
      await user.click(screen.getByRole('button', { name: 'pass the check' }));
      await user.type(screen.getByLabelText(tn.confirm.serviceDescriptionLabel), '   ');
      expect(screen.getByRole('button', { name: t.resubmit.submit })).toBeDisabled();
    });

    describe('when it fails', () => {
      async function submitFailing(error: Error) {
        mocks.mutate.mockImplementation((_variables: unknown, options: MutateOptions) => options.onError?.(error));
        const user = userEvent.setup();
        const view = renderDialog();
        await goToCheck(user);
        await user.click(screen.getByRole('button', { name: 'pass the check' }));
        await user.click(screen.getByRole('button', { name: t.resubmit.submit }));
        return { ...view, user };
      }

      it('sends the problems back to the check step', async () => {
        const problems: RegistrationProblem[] = [{ field: 'address', message: 'Street is missing' }];
        mocks.parseIncomplete.mockReturnValue(problems);
        const { onOpenChange } = await submitFailing(new Error('422'));

        expect(mocks.toastError).toHaveBeenCalledWith(t.resubmit.failed);
        expect(stepName()).toBe('check');
        expect(screen.getByTestId('check')).toHaveTextContent('false');
        expect(screen.getByTestId('problems')).toHaveTextContent('Street is missing');
        expect(onOpenChange).not.toHaveBeenCalled();
      });

      it('only reports an error that carries no problems', async () => {
        mocks.parseIncomplete.mockReturnValue(null);
        const { onOpenChange } = await submitFailing(new Error('500'));
        expect(mocks.toastError).toHaveBeenCalledWith(t.resubmit.failed);
        expect(screen.getByTestId('check')).toHaveTextContent('true');
        expect(onOpenChange).not.toHaveBeenCalled();
      });

      it('keeps the check when the server found no problems to list', async () => {
        mocks.parseIncomplete.mockReturnValue([]);
        await submitFailing(new Error('422'));
        expect(screen.getByTestId('check')).toHaveTextContent('true');
      });
    });
  });
});
