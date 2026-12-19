import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { interpolate } from '@weldsuite/i18n/provider';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import type { FlowWorkspaceSettings } from '@weldsuite/app-api-client/domains/flow-portfolio';

type SaveOptions = { onSuccess?: () => void; onError?: () => void };
const mocks = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false, toastSuccess: vi.fn(), toastError: vi.fn() }));
const i18n = { language: 'en', t: en, format: interpolate, plural: () => '' };

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => i18n }));
vi.mock('@/hooks/queries/use-flow-portfolio-queries', () => ({
  useSaveIntakeSettings: () => ({ mutate: mocks.mutate, isPending: mocks.isPending }),
}));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));

import { ModelSubmenu, useModelDraft } from './model-menu';

const copy = en.flowPortfolio.intake.model;

const settings = (overrides: Partial<FlowWorkspaceSettings> = {}): FlowWorkspaceSettings => ({
  id: 'fws_1',
  scoringModel: [
    { key: 'value', label: 'Value', weight: 60, inverse: false },
    { key: 'risk', label: 'Risk', weight: 40, inverse: true },
  ],
  portfolioBoardIds: ['u1'],
  expenseApprovalLimit: '5000',
  updatedBy: null,
  updatedAt: null,
  ...overrides,
});

const STABLE = settings();
const people = [
  { value: 'u1', label: 'Ada' },
  { value: 'u2', label: 'Grace' },
];
const nameOf = (id: string) => `name-${id}`;

interface HarnessProps {
  settings: FlowWorkspaceSettings | undefined;
  isError?: boolean;
  canEdit?: boolean;
  onRetry?: () => void;
  onKeyDown?: (key: string) => void;
}

function Harness({ settings: current, isError = false, canEdit = true, onRetry = () => {}, onKeyDown }: Readonly<HarnessProps>) {
  const draft = useModelDraft(current);
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div onKeyDown={(event) => onKeyDown?.(event.key)}>
      <DropdownMenu>
        <DropdownMenuTrigger>open menu</DropdownMenuTrigger>
        <DropdownMenuContent>
          <ModelSubmenu settings={current} isError={isError} onRetry={onRetry} draft={draft} canEdit={canEdit} nameOf={nameOf} people={people} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

async function openSubmenu() {
  await userEvent.click(screen.getByRole('button', { name: 'open menu' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: copy.title }));
}

beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.toastSuccess.mockReset();
  mocks.toastError.mockReset();
  mocks.isPending = false;
});

describe('useModelDraft', () => {
  it('starts empty without settings and follows the settings once they load', () => {
    const { result, rerender } = renderHook(({ s }) => useModelDraft(s), { initialProps: { s: undefined as FlowWorkspaceSettings | undefined } });
    expect(result.current).toMatchObject({ model: [], board: [], limit: '' });
    rerender({ s: settings() });
    expect(result.current.model.map((c) => c.weight)).toEqual([60, 40]);
    expect(result.current.board).toEqual(['u1']);
    expect(result.current.limit).toBe('5000');
  });

  it('clamps weights to whole percents between 0 and 100', () => {
    const { result } = renderHook(() => useModelDraft(STABLE));
    act(() => result.current.setWeight('value', '150'));
    expect(result.current.model[0].weight).toBe(100);
    act(() => result.current.setWeight('value', '-5'));
    expect(result.current.model[0].weight).toBe(0);
    act(() => result.current.setWeight('value', '12.6'));
    expect(result.current.model[0].weight).toBe(13);
    act(() => result.current.setWeight('value', 'abc'));
    expect(result.current.model[0].weight).toBe(0);
    expect(result.current.model[1].weight).toBe(40);
  });

  it('toggles board members and sets the limit', () => {
    const { result } = renderHook(() => useModelDraft(STABLE));
    act(() => result.current.toggleMember('u2'));
    expect(result.current.board).toEqual(['u1', 'u2']);
    act(() => result.current.toggleMember('u1'));
    expect(result.current.board).toEqual(['u2']);
    act(() => result.current.setLimit('900'));
    expect(result.current.limit).toBe('900');
  });
});

describe('ModelSubmenu', () => {
  it('shows a spinner while the settings load', async () => {
    const { baseElement } = render(<Harness settings={undefined} />);
    await openSubmenu();
    expect(baseElement.querySelector('.animate-spin')).not.toBeNull();
    expect(screen.queryByText(copy.save)).not.toBeInTheDocument();
  });

  it('says it could not load and retries', async () => {
    const onRetry = vi.fn();
    render(<Harness settings={undefined} isError onRetry={onRetry} />);
    await openSubmenu();
    expect(await screen.findByRole('alert')).toHaveTextContent(en.flowPortfolio.common.loadFailed);
    await userEvent.click(screen.getByRole('menuitem', { name: en.flowPortfolio.common.retry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the weights with a valid total and saves the model', async () => {
    render(<Harness settings={STABLE} />);
    await openSubmenu();
    expect(await screen.findByText('Total 100%')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(`(${copy.inverse})`)).toBeInTheDocument();
    expect(screen.getByLabelText('Weight of Value')).toHaveValue('60');

    await userEvent.click(screen.getByRole('menuitem', { name: copy.save }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    const [payload, options] = mocks.mutate.mock.calls[0] as [unknown, SaveOptions];
    expect(payload).toEqual({
      scoringModel: settings().scoringModel,
      portfolioBoardIds: ['u1'],
      expenseApprovalLimit: 5000,
    });
    options.onSuccess?.();
    expect(mocks.toastSuccess).toHaveBeenCalledWith(copy.saved);
    options.onError?.();
    expect(mocks.toastError).toHaveBeenCalledWith(en.flowPortfolio.common.saveFailed);
  });

  it('sends a null limit when the field is cleared', async () => {
    render(<Harness settings={STABLE} />);
    await openSubmenu();
    await userEvent.clear(await screen.findByLabelText(copy.limit));
    await userEvent.click(screen.getByRole('menuitem', { name: copy.save }));
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ expenseApprovalLimit: null });
  });

  it('flags a total other than 100 and disables Save', async () => {
    render(<Harness settings={STABLE} />);
    await openSubmenu();
    const input = await screen.findByLabelText('Weight of Value');
    await userEvent.clear(input);
    await userEvent.type(input, '70');
    expect(screen.getByText('Total 110%')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Weights must add up to 100% (now 110%)');
    expect(screen.getByRole('menuitem', { name: copy.save })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('menuitem', { name: copy.save }));
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it('disables Save while a save is pending', async () => {
    mocks.isPending = true;
    render(<Harness settings={STABLE} />);
    await openSubmenu();
    expect(await screen.findByRole('menuitem', { name: copy.save })).toHaveAttribute('aria-disabled', 'true');
  });

  it('toggles board members in the nested submenu and saves them', async () => {
    render(<Harness settings={STABLE} />);
    await openSubmenu();
    const boardTrigger = await screen.findByRole('menuitem', { name: new RegExp(copy.board) });
    expect(boardTrigger).toHaveTextContent('1');
    await userEvent.click(boardTrigger);
    const grace = await screen.findByRole('menuitemcheckbox', { name: 'name-u2' });
    expect(screen.getByRole('menuitemcheckbox', { name: 'name-u1' })).toBeChecked();
    expect(grace).not.toBeChecked();
    await userEvent.click(grace);
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: 'name-u2' })).toBeChecked());
    await userEvent.click(screen.getByRole('menuitemcheckbox', { name: 'name-u1' }));
    await waitFor(() => expect(screen.getByRole('menuitemcheckbox', { name: 'name-u1' })).not.toBeChecked());
  });

  it('is read only without edit permission', async () => {
    render(<Harness settings={STABLE} canEdit={false} />);
    await openSubmenu();
    expect(await screen.findByText(copy.readOnly)).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: copy.save })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Weight of Value')).toBeDisabled();
    expect(screen.getByLabelText(copy.limit)).toBeDisabled();
  });

  it('keeps typing keys in the inputs, but lets Escape through', async () => {
    const seen = vi.fn();
    render(<Harness settings={STABLE} onKeyDown={seen} />);
    await openSubmenu();
    const input = await screen.findByLabelText('Weight of Value');
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowLeft}a');
    expect(seen).not.toHaveBeenCalledWith('ArrowLeft');
    expect(seen).not.toHaveBeenCalledWith('a');
    await userEvent.keyboard('{Escape}');
    expect(seen).toHaveBeenCalledWith('Escape');
  });
});
