import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { ApiError } from '@weldsuite/api-client';
import type { ExecutionDetailDto } from './execution-detail-client';

const push = vi.fn();
const cancelMutate = vi.fn();
const retryMutate = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
let cancelPending = false;

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, language: 'en' }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push }),
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('sonner', () => ({ toast: { success: (m: string) => toastSuccess(m), error: (m: string) => toastError(m) } }));
vi.mock('@/hooks/realtime/use-execution-realtime', () => ({
  useExecutionRealtime: () => ({ status: null, progress: null, isLive: false }),
}));
vi.mock('./approval-panel', () => ({ ApprovalPanel: () => null }));
vi.mock('@/hooks/queries/use-automation-queries', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/queries/use-automation-queries')>(
    '@/hooks/queries/use-automation-queries',
  );
  return {
    ...actual,
    useCancelExecution: () => ({ mutate: cancelMutate, isPending: cancelPending }),
    useRetryExecution: () => ({ mutate: retryMutate, isPending: false }),
  };
});

const { ExecutionDetailClient } = await import('./execution-detail-client');
const d = en.weldconnect.executionDetail;

function makeExecution(over: Partial<ExecutionDetailDto>): ExecutionDetailDto {
  return {
    id: 'wex_abc123456',
    workflowId: 'wf_1',
    workflowName: 'Notify team',
    status: 'running',
    steps: [],
    input: null,
    error: null,
    ...over,
  } as ExecutionDetailDto;
}

function step(id: string, name: string, status: string) {
  return {
    id,
    name,
    type: 'send_notification',
    status,
    duration: null,
    startedAt: null,
    completedAt: null,
    input: null,
    output: null,
    error: null,
  };
}

describe('ExecutionDetailClient: Cancel', () => {
  beforeEach(() => {
    cancelMutate.mockReset();
    retryMutate.mockReset();
    toastSuccess.mockClear();
    toastError.mockClear();
    push.mockClear();
    cancelPending = false;
  });

  it('asks in an in-app dialog (not window.confirm) before cancelling, and sends nothing until confirmed', () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<ExecutionDetailClient execution={makeExecution({ status: 'running' })} initialLogs={[]} />);

    const button = screen.getByRole('button', { name: d.cancelExecution });
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(d.cancelDialogTitle)).toBeTruthy();
    expect(cancelMutate).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: d.cancelDialogConfirm }));
    expect(cancelMutate).toHaveBeenCalledWith('wex_abc123456', expect.any(Object));
    confirmSpy.mockRestore();
  });

  it('does not cancel when the dialog is dismissed with "keep running"', () => {
    render(<ExecutionDetailClient execution={makeExecution({ status: 'running' })} initialLogs={[]} />);
    fireEvent.click(screen.getByRole('button', { name: d.cancelExecution }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: d.cancelDialogKeep }));
    expect(cancelMutate).not.toHaveBeenCalled();
  });

  it('toasts success and failure from the mutation callbacks', () => {
    render(<ExecutionDetailClient execution={makeExecution({ status: 'running' })} initialLogs={[]} />);
    fireEvent.click(screen.getByRole('button', { name: d.cancelExecution }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: d.cancelDialogConfirm }));

    const [, callbacks] = cancelMutate.mock.calls[0] as [string, { onSuccess: () => void; onError: () => void }];
    callbacks.onSuccess();
    expect(toastSuccess).toHaveBeenCalledWith(d.toasts.cancelled);
    callbacks.onError();
    expect(toastError).toHaveBeenCalledWith(d.toasts.cancelFailed);
  });

  it('disables the Cancel button while the request is pending', () => {
    cancelPending = true;
    render(<ExecutionDetailClient execution={makeExecution({ status: 'running' })} initialLogs={[]} />);
    expect((screen.getByRole('button', { name: d.cancelExecution }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers no Cancel on a finished run', () => {
    render(<ExecutionDetailClient execution={makeExecution({ status: 'completed' })} initialLogs={[]} />);
    expect(screen.queryByRole('button', { name: d.cancelExecution })).toBeNull();
  });
});

describe('ExecutionDetailClient: Retry', () => {
  beforeEach(() => {
    retryMutate.mockReset();
    toastSuccess.mockClear();
    push.mockClear();
  });

  it('warns that already-successful steps will run again and only retries once confirmed', () => {
    const execution = makeExecution({
      status: 'failed',
      steps: [step('s1', 'Send notification', 'success'), step('s2', 'Create task', 'failed')],
    });
    render(<ExecutionDetailClient execution={execution} initialLogs={[]} />);

    fireEvent.click(screen.getByRole('button', { name: d.retryExecution }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(d.retryDialogTitle)).toBeTruthy();
    expect(within(dialog).getByText(d.retryDialogDescription)).toBeTruthy();
    expect(
      within(dialog).getByText(d.retryDialogRerunSteps.replace('{count}', '1').replace('{steps}', 'Send notification')),
    ).toBeTruthy();
    expect(retryMutate).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: d.retryDialogConfirm }));
    expect(retryMutate).toHaveBeenCalledWith('wex_abc123456', expect.any(Object));

    const [, callbacks] = retryMutate.mock.calls[0] as [string, { onSuccess: (r: { data: { id: string } }) => void }];
    callbacks.onSuccess({ data: { id: 'wex_new' } });
    expect(toastSuccess).toHaveBeenCalledWith('Retry started');
    expect(push).toHaveBeenCalledWith('/weldconnect/executions/wex_new');
  });

  it('leaves out the step list when nothing succeeded before the failure', () => {
    render(
      <ExecutionDetailClient
        execution={makeExecution({ status: 'failed', steps: [step('s1', 'Create task', 'failed')] })}
        initialLogs={[]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: d.retryExecution }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(d.retryDialogDescription)).toBeTruthy();
    expect(within(dialog).queryByText(/Already successful/)).toBeNull();
  });

  it('offers no Retry once the workflow is deleted (the API would answer 404: TASK-1428)', () => {
    render(
      <ExecutionDetailClient
        execution={makeExecution({ status: 'failed' })}
        initialLogs={[]}
        workflow={{ name: null, deleted: true }}
      />,
    );
    expect(screen.queryByRole('button', { name: d.retryExecution })).toBeNull();
    expect(screen.queryByRole('button', { name: d.viewWorkflow })).toBeNull();
  });

  it("names the run after its workflow's current name", () => {
    render(
      <ExecutionDetailClient
        execution={makeExecution({ status: 'failed' })}
        initialLogs={[]}
        workflow={{ name: 'Renamed workflow', deleted: false }}
      />,
    );
    expect(screen.getAllByText(/Renamed workflow/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Notify team/)).toBeNull();
  });

  it('says why a retry was refused when the workflow is gone', () => {
    render(<ExecutionDetailClient execution={makeExecution({ status: 'failed' })} initialLogs={[]} />);
    fireEvent.click(screen.getByRole('button', { name: d.retryExecution }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: d.retryDialogConfirm }));
    const [, callbacks] = retryMutate.mock.calls[0] as [string, { onError: (err: unknown) => void }];
    callbacks.onError(new ApiError('Workflow not found', 404, { error: { code: 'NOT_FOUND' } }));
    expect(toastError).toHaveBeenCalledWith(d.toasts.workflowDeleted);
  });
});

describe('ExecutionDetailClient: a skipped run', () => {
  it('shows the Skipped status and the reason, not a failure', () => {
    const message = 'Skipped: "Notify team" is already at its concurrent run limit.';
    render(<ExecutionDetailClient execution={makeExecution({ status: 'skipped', error: { message } })} initialLogs={[]} />);

    expect(screen.getByText(d.statuses.skipped)).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(d.executionFailed)).toBeNull();
  });
});

describe('ExecutionDetailClient: the steps card', () => {
  const stepsText = (successful: number, total: number) =>
    d.stepsCompleted.replace('{successful}', String(successful)).replace('{total}', String(total));

  it('reads as fully done on a completed run that skipped a branch', () => {
    const steps = [step('1', 'Check', 'success'), step('2', 'Yes', 'success'), step('3', 'No', 'skipped')];
    render(<ExecutionDetailClient execution={makeExecution({ status: 'completed', steps, totalSteps: 3 })} initialLogs={[]} />);
    expect(screen.getByText(stepsText(3, 3))).toBeTruthy();
  });

  it('counts the steps that still have to start while a run waits for an approval', () => {
    const steps = [step('1', 'Approval', 'waiting_for_input')];
    render(<ExecutionDetailClient execution={makeExecution({ status: 'waiting_for_input', steps, totalSteps: 4 })} initialLogs={[]} />);
    expect(screen.getByText(stepsText(0, 4))).toBeTruthy();
  });
});
