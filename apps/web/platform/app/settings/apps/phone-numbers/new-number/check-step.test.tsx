import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RegistrationCheck } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  state: { isPending: false, isError: false },
}));

vi.mock('@/hooks/queries/use-phone-number-registration-queries', () => ({
  useCheckRegistration: () => ({ mutate: mocks.mutate, ...mocks.state }),
}));

import { CheckStep } from './check-step';
import { ProblemList } from './problem-list';

const t = en.settings.phoneNumbers.newNumber;

function renderStep(result: RegistrationCheck | null, overrides: { onResult?: (r: RegistrationCheck | null) => void; onFix?: (s: string) => void } = {}) {
  const onResult = overrides.onResult ?? vi.fn();
  const onFix = overrides.onFix ?? vi.fn();
  render(
    <CheckStep requirementId="req1" identityId="vrid1" addressId="vrad1" result={result} onResult={onResult} onFix={onFix} />,
  );
  return { onResult, onFix };
}

describe('CheckStep', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.isPending = false;
    mocks.state.isError = false;
  });

  it('runs the check once on arrival with the chosen identity and address', () => {
    const { onResult } = renderStep(null);
    expect(onResult).toHaveBeenCalledWith(null);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutate.mock.calls[0]![0]).toEqual({ requirementId: 'req1', identityId: 'vrid1', addressId: 'vrad1' });
  });

  it('hands the carrier answer to the page', () => {
    const { onResult } = renderStep(null);
    const answer: RegistrationCheck = { ok: true };
    const options = mocks.mutate.mock.calls[0]![1] as { onSuccess: (a: RegistrationCheck) => void };
    options.onSuccess(answer);
    expect(onResult).toHaveBeenLastCalledWith(answer);
  });

  it('shows that the check is running', () => {
    mocks.state.isPending = true;
    renderStep(null);
    expect(screen.getByRole('status')).toHaveTextContent(t.check.running);
    expect(screen.queryByRole('button', { name: t.check.recheck })).not.toBeInTheDocument();
  });

  it('shows an error and lets the check be tried again when it could not run', async () => {
    mocks.state.isError = true;
    renderStep(null);
    expect(screen.getByText(t.check.failed)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t.check.recheck }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
  });

  it('says everything is there when the check passed', () => {
    renderStep({ ok: true });
    expect(screen.getByText(t.check.ok)).toBeInTheDocument();
  });

  it('lists the problems, each with a way to the step that fixes it', async () => {
    const { onFix } = renderStep({
      ok: false,
      problems: [
        { field: null, message: '1 Identity Proof(s) required' },
        { field: 'address', message: 'City is wrong' },
        { field: 'first_name', message: 'First name is missing' },
        { field: null, message: 'Something else' },
      ],
    });
    expect(screen.getByText(t.check.problemsTitle)).toBeInTheDocument();
    expect(screen.getByText('Something else')).toBeInTheDocument();
    // The problem that belongs to no step has no fix button.
    expect(screen.getAllByRole('button', { name: /^Fix in / })).toHaveLength(3);

    await userEvent.click(screen.getByRole('button', { name: 'Fix in Documents' }));
    expect(onFix).toHaveBeenCalledWith('documents');
    await userEvent.click(screen.getByRole('button', { name: 'Fix in Address' }));
    expect(onFix).toHaveBeenCalledWith('address');
    await userEvent.click(screen.getByRole('button', { name: 'Fix in Identity' }));
    expect(onFix).toHaveBeenCalledWith('identity');
  });

  it('checks again on request', async () => {
    const { onResult } = renderStep({ ok: false, problems: [{ field: null, message: 'Nope' }] });
    await userEvent.click(screen.getByRole('button', { name: t.check.recheck }));
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    expect(onResult).toHaveBeenCalledTimes(2);
  });
});

describe('ProblemList', () => {
  it('shows nothing without problems', () => {
    const { container, rerender } = render(<ProblemList problems={undefined} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ProblemList problems={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists what the carrier found wrong with the step', () => {
    render(
      <ProblemList
        problems={[
          { field: 'city', message: 'City is wrong' },
          { field: null, message: 'Postal code is missing' },
        ]}
      />,
    );
    expect(screen.getByText(t.check.problemsHere)).toBeInTheDocument();
    expect(screen.getByText('City is wrong')).toBeInTheDocument();
    expect(screen.getByText('Postal code is missing')).toBeInTheDocument();
  });
});
