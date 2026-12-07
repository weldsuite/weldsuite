import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CoverageCity,
  RegistrationAddress,
  RegistrationCheck,
  RegistrationIdentity,
  RegistrationProblem,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';

// The steps have their own tests: here each one is a stub that shows what the body gave it.
vi.mock('./identity-step', () => ({
  IdentityStep: (props: {
    identityId: string | null;
    identityType: string | null;
    problems?: readonly RegistrationProblem[];
    onIdentityTypeChange: (type: 'business') => void;
    onSelect: (identity: RegistrationIdentity) => void;
  }) => (
    <div data-testid="identity-step">
      <span>{`identity=${props.identityId ?? 'none'} type=${props.identityType ?? 'none'}`}</span>
      <span>{`problems=${props.problems?.map((p) => p.message).join('|') ?? 'none'}`}</span>
      <button type="button" onClick={() => props.onIdentityTypeChange('business')}>
        choose business
      </button>
      <button
        type="button"
        onClick={() =>
          props.onSelect({
            id: 'idn_new',
            identityType: 'business',
            firstName: null,
            lastName: null,
            companyName: 'Acme',
            countryCode: 'NL',
            createdAt: '',
          })
        }
      >
        pick new identity
      </button>
      <button
        type="button"
        onClick={() =>
          props.onSelect({
            id: 'idn_1',
            identityType: 'personal',
            firstName: 'Ada',
            lastName: 'Lovelace',
            companyName: null,
            countryCode: 'NL',
            createdAt: '',
          })
        }
      >
        pick same identity
      </button>
    </div>
  ),
}));
vi.mock('./address-step', () => ({
  AddressStep: (props: {
    identityId: string;
    addressId: string | null;
    areaName: string | null;
    searchCity: CoverageCity | null;
    problems?: readonly RegistrationProblem[];
    onSelect: (address: RegistrationAddress) => void;
  }) => (
    <div data-testid="address-step">
      <span>{`identity=${props.identityId} address=${props.addressId ?? 'none'} area=${props.areaName ?? 'none'} city=${props.searchCity?.name ?? 'none'}`}</span>
      <span>{`problems=${props.problems?.map((p) => p.message).join('|') ?? 'none'}`}</span>
      <button
        type="button"
        onClick={() =>
          props.onSelect({
            id: 'adr_new',
            identityId: props.identityId,
            countryCode: 'NL',
            address: 'Damrak 1',
            cityName: 'Amsterdam',
            postalCode: '1012',
            createdAt: '',
          })
        }
      >
        pick address
      </button>
    </div>
  ),
}));
vi.mock('./documents-step', () => ({
  DocumentsStep: (props: {
    identityType: string;
    identityId: string;
    addressId: string;
    problems?: readonly RegistrationProblem[];
  }) => (
    <div data-testid="documents-step">
      {`${props.identityType} ${props.identityId} ${props.addressId} problems=${props.problems?.map((p) => p.message).join('|') ?? 'none'}`}
    </div>
  ),
}));
vi.mock('./check-step', () => ({
  CheckStep: (props: {
    requirementId: string;
    identityId: string;
    addressId: string;
    result: RegistrationCheck | null;
    onResult: (result: RegistrationCheck | null) => void;
    onFix: (step: 'identity') => void;
  }) => (
    <div data-testid="check-step">
      <span>{`${props.requirementId} ${props.identityId} ${props.addressId} result=${props.result ? String(props.result.ok) : 'none'}`}</span>
      <button type="button" onClick={() => props.onResult({ ok: true })}>
        report ok
      </button>
      <button type="button" onClick={() => props.onFix('identity')}>
        fix identity
      </button>
    </div>
  ),
}));

import {
  RegistrationStepBody,
  canLeaveStep,
  type RegistrationSelection,
  type RegistrationStep,
} from './registration-flow';

const requirement = { id: 'req_1', countryCode: 'NL' } as RegistrationRequirement;

const full: RegistrationSelection = { identityId: 'idn_1', identityType: 'personal', addressId: 'adr_1' };
const empty: RegistrationSelection = { identityId: null, identityType: null, addressId: null };

describe('canLeaveStep', () => {
  it('needs an identity to leave the identity step', () => {
    expect(canLeaveStep('identity', empty, true, null)).toBe(false);
    expect(canLeaveStep('identity', { ...empty, identityId: 'idn_1' }, true, null)).toBe(true);
  });

  it('needs an identity and an address to leave the address step', () => {
    expect(canLeaveStep('address', empty, true, null)).toBe(false);
    expect(canLeaveStep('address', { ...empty, identityId: 'idn_1' }, true, null)).toBe(false);
    expect(canLeaveStep('address', { ...empty, addressId: 'adr_1' }, true, null)).toBe(false);
    expect(canLeaveStep('address', full, true, null)).toBe(true);
  });

  it('follows the documents when leaving the documents step', () => {
    expect(canLeaveStep('documents', full, false, null)).toBe(false);
    expect(canLeaveStep('documents', full, true, null)).toBe(true);
  });

  it('needs a passed check to leave the check step', () => {
    expect(canLeaveStep('check', full, true, null)).toBe(false);
    expect(canLeaveStep('check', full, true, { ok: false, problems: [] })).toBe(false);
    expect(canLeaveStep('check', full, true, { ok: true })).toBe(true);
  });

  it('lets the person leave a step that asks for nothing', () => {
    expect(canLeaveStep('number', empty, false, null)).toBe(true);
    expect(canLeaveStep('confirm', empty, false, null)).toBe(true);
  });
});

function renderBody(
  step: RegistrationStep,
  overrides: Partial<Parameters<typeof RegistrationStepBody>[0]> = {},
) {
  const onSelectionChange = vi.fn();
  const onCheckChange = vi.fn();
  const onFix = vi.fn();
  render(
    <RegistrationStepBody
      step={step}
      requirement={requirement}
      selection={full}
      onSelectionChange={onSelectionChange}
      areaName="Amsterdam"
      searchCity={{ id: 'city_ams', name: 'Amsterdam' }}
      check={null}
      onCheckChange={onCheckChange}
      problems={[]}
      onFix={onFix}
      {...overrides}
    />,
  );
  return { onSelectionChange, onCheckChange, onFix };
}

describe('RegistrationStepBody', () => {
  it('shows the identity step with the selection and only its own problems', () => {
    renderBody('identity', {
      problems: [
        { field: 'first_name', message: 'bad name' },
        { field: 'address', message: 'bad street' },
      ],
    });
    expect(screen.getByTestId('identity-step')).toHaveTextContent('identity=idn_1 type=personal');
    expect(screen.getByTestId('identity-step')).toHaveTextContent('problems=bad name');
    expect(screen.getByTestId('identity-step')).not.toHaveTextContent('bad street');
  });

  it('keeps the rest of the selection when only the identity type changes', async () => {
    const user = userEvent.setup();
    const { onSelectionChange } = renderBody('identity');
    await user.click(screen.getByRole('button', { name: 'choose business' }));
    expect(onSelectionChange).toHaveBeenCalledWith({ ...full, identityType: 'business' });
  });

  it('starts the address over when another identity is picked', async () => {
    const user = userEvent.setup();
    const { onSelectionChange } = renderBody('identity');
    await user.click(screen.getByRole('button', { name: 'pick new identity' }));
    expect(onSelectionChange).toHaveBeenCalledWith({ identityId: 'idn_new', identityType: 'business', addressId: null });
  });

  it('keeps the address when the same identity is picked again', async () => {
    const user = userEvent.setup();
    const { onSelectionChange } = renderBody('identity');
    await user.click(screen.getByRole('button', { name: 'pick same identity' }));
    expect(onSelectionChange).toHaveBeenCalledWith({ identityId: 'idn_1', identityType: 'personal', addressId: 'adr_1' });
  });

  it('shows the address step with the number area and city, and stores the picked address', async () => {
    const user = userEvent.setup();
    const { onSelectionChange } = renderBody('address', {
      problems: [{ field: 'address', message: 'bad street' }],
    });
    expect(screen.getByTestId('address-step')).toHaveTextContent(
      'identity=idn_1 address=adr_1 area=Amsterdam city=Amsterdam',
    );
    expect(screen.getByTestId('address-step')).toHaveTextContent('problems=bad street');
    await user.click(screen.getByRole('button', { name: 'pick address' }));
    expect(onSelectionChange).toHaveBeenCalledWith({ ...full, addressId: 'adr_new' });
  });

  it('shows no address step before an identity is chosen', () => {
    renderBody('address', { selection: empty });
    expect(screen.queryByTestId('address-step')).not.toBeInTheDocument();
  });

  it('shows the documents step for the identity type and the address', () => {
    renderBody('documents', { problems: [{ field: 'proofs', message: 'bad scan' }] });
    expect(screen.getByTestId('documents-step')).toHaveTextContent('personal idn_1 adr_1 problems=bad scan');
  });

  it('shows no documents step before the identity, its type and the address are known', () => {
    renderBody('documents', { selection: { ...full, addressId: null } });
    expect(screen.queryByTestId('documents-step')).not.toBeInTheDocument();
  });

  it('shows no documents step without an identity type', () => {
    renderBody('documents', { selection: { ...full, identityType: null } });
    expect(screen.queryByTestId('documents-step')).not.toBeInTheDocument();
  });

  it('shows the check step, passes its result up and sends a fix to the step it belongs to', async () => {
    const user = userEvent.setup();
    const { onCheckChange, onFix } = renderBody('check', { check: { ok: false, problems: [] } });
    expect(screen.getByTestId('check-step')).toHaveTextContent('req_1 idn_1 adr_1 result=false');

    await user.click(screen.getByRole('button', { name: 'report ok' }));
    expect(onCheckChange).toHaveBeenCalledWith({ ok: true });
    await user.click(screen.getByRole('button', { name: 'fix identity' }));
    expect(onFix).toHaveBeenCalledWith('identity');
  });

  it('shows no check step before an identity and an address are chosen', () => {
    renderBody('check', { selection: { ...full, identityId: null } });
    expect(screen.queryByTestId('check-step')).not.toBeInTheDocument();
  });
});
