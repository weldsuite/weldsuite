import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const nav = vi.hoisted(() => ({ search: '', replace: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  useRouter: () => nav,
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@/lib/workspace-url-rewrite', () => ({ useWorkspaceHref: () => (href: string) => href }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => {} }));
vi.mock('@/components/weldagent-wrapper', () => ({ usePageAgentContext: () => {} }));
vi.mock('@/lib/events/data-events', () => ({ useDataEvent: () => {} }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: async () => ({ data: [] }) }) }),
}));
const api = vi.hoisted(() => ({ save: vi.fn(), setStatus: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { error: api.toastError, success: vi.fn() } }));
vi.mock('@/hooks/queries/use-automation-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-automation-queries')>()),
  useUpdateWorkflow: () => ({ mutate: vi.fn(), mutateAsync: api.save, isPending: false }),
  useUpdateWorkflowStatus: () => ({ mutate: api.setStatus, isPending: false }),
}));
vi.mock('./components/runs-panel', () => ({
  RunsPanel: ({ onClose }: { onClose: () => void }) => <button type="button" onClick={onClose}>close runs</button>,
}));
// React Flow needs a real layout; the editor only needs its clicks.
vi.mock('@weldsuite/ui/components/workflow-canvas', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/ui/components/workflow-canvas')>()),
  WorkflowCanvas: ({ steps, onSelectTrigger, onSelectStep }: {
    steps: { id: string; name: string }[];
    onSelectTrigger: () => void;
    onSelectStep: (index: number) => void;
  }) => (
    <>
      <button type="button" onClick={onSelectTrigger}>the trigger</button>
      {steps.map((step, index) => <button type="button" key={step.id} onClick={() => onSelectStep(index)}>{step.name}</button>)}
    </>
  ),
}));

import { ApiError } from '@weldsuite/api-client';
import { WorkflowEditorClient } from './workflow-editor-client';

type Props = ComponentProps<typeof WorkflowEditorClient>;

const http = (id: string, header: string, body: unknown) => ({
  id, name: id, type: 'http_request', order: 0,
  config: { url: 'https://example.com', method: 'POST', headers: { [header]: '1' }, body },
});

function mount(workflow: Partial<Props['workflow']> = {}, props: Partial<Props> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider initialLanguage="en">
        <WorkflowEditorClient
          workflow={{ id: 'wf_1', name: 'Test', status: 'draft', triggers: [], steps: [], ...workflow }}
          actionTypes={[]}
          triggerTypes={[]}
          entityEvents={[
            { entityType: 'company', label: 'Company', category: 'CRM', events: [{ id: 'created', name: 'Company: Created' }] },
            { entityType: 'ticket', label: 'Ticket', category: 'Helpdesk', events: [{ id: 'created', name: 'Ticket: Created' }] },
          ]}
          {...props}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.search = '';
  nav.replace.mockImplementation((href: string) => { nav.search = href.split('?')[1] ?? ''; });
});

describe('WorkflowEditorClient', () => {
  it('shows each HTTP step with its own headers and body', async () => {
    const user = mount({ steps: [http('one', 'X-One', { a: 1 }), http('two', 'X-Two', 'plain')] });

    await user.click(screen.getByRole('button', { name: 'one' }));
    expect(screen.getByDisplayValue('X-One')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'two' }));
    expect(screen.getByDisplayValue('X-Two')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('X-One')).not.toBeInTheDocument();

    const body = screen.getByDisplayValue('plain');
    await user.clear(body);
    await user.type(body, '{{"b":2}');
    expect(body).toHaveValue('{"b":2}');

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.queryByDisplayValue('X-Two')).not.toBeInTheDocument();
  });

  it('reads the settings a trigger keeps under config', async () => {
    const user = mount({ triggers: [{ type: 'feed', config: { feedUrl: 'https://example.com/rss.xml' } }] });
    await user.click(screen.getByRole('button', { name: 'the trigger' }));
    expect(await screen.findByDisplayValue('https://example.com/rss.xml')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /RSS/, pressed: true })).toBeInTheDocument();
  });

  it('takes the panel out of the address when the runs panel closes', async () => {
    nav.search = 'panel=runs';
    const user = mount();
    await user.click(screen.getByRole('button', { name: 'close runs' }));
    expect(nav.replace).toHaveBeenCalledWith('/weldconnect/workflows/wf_1/edit', { scroll: false });
    expect(screen.queryByRole('button', { name: 'close runs' })).not.toBeInTheDocument();
  });

  it('closes the runs panel on Escape, unless something in front took the key', () => {
    nav.search = 'panel=runs';
    mount();
    const swallow = (event: Event) => event.preventDefault();
    document.body.addEventListener('keydown', swallow);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    document.body.removeEventListener('keydown', swallow);
    expect(screen.getByRole('button', { name: 'close runs' })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'close runs' })).not.toBeInTheDocument();
  });

  it('offers a helpdesk workflow the helpdesk events only', async () => {
    const user = mount({ triggers: [{ type: 'entity_event', entityType: 'ticket', eventType: 'created' }] }, { module: 'helpdesk' });
    await user.click(screen.getByRole('button', { name: 'the trigger' }));
    expect(screen.queryByText(/Company/)).not.toBeInTheDocument();
  });

  it('names the webhook secret buttons', async () => {
    const user = mount(
      { triggers: [{ type: 'webhook' }] },
      { webhookData: { id: 'wh_1', url: 'https://example.com/hook', secret: 'shh', validateSignature: true } as unknown as Props['webhookData'] },
    );
    await user.click(screen.getByRole('button', { name: 'the trigger' }));
    expect(await screen.findByRole('button', { name: 'Copy webhook URL' })).toBeInTheDocument();
  });

  it('asks before a condition takes the steps in its branches along', async () => {
    const user = mount({
      steps: [
        { id: 'check', name: 'check', type: 'condition', order: 0, config: {} },
        { ...http('inside', 'X-In', 'plain'), order: 1, parentBranchId: 'check_if' },
        { ...http('after', 'X-After', 'plain'), order: 2 },
      ],
    });
    await user.click(screen.getByRole('button', { name: 'check' }));
    const remove = async () => {
      const buttons = screen.getAllByRole('button', { name: /^(Remove|Delete)/ });
      await user.click(buttons[buttons.length - 1]!);
      return screen.findByRole('dialog', { name: /./ });
    };
    const dialog = await remove();
    expect(dialog).toHaveTextContent('inside');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'inside' })).toBeInTheDocument();

    await user.click(within(await remove()).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByRole('button', { name: 'inside' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'after' })).toBeInTheDocument();
  });
});

describe('Publishing a workflow', () => {
  const body = (details: unknown) => ({ error: { code: 'BAD_REQUEST', details } });
  it.each([
    ['a full plan', new ApiError('Full', 403, { error: { code: 'PLAN_LIMIT_REACHED', message: 'Your plan is full.' } }), /^Your plan is full\.$/],
    ['an action that is not there', new ApiError('No', 400, body({ reason: 'weldconnect_unsupported' })), /./],
    [
      'an app that is not connected',
      new ApiError('No', 400, body({ reason: 'weldconnect_unsupported', issues: [{ code: 'integration_not_connected' }] })),
      /app that is not connected/,
    ],
    ['anything else', new ApiError('Broken', 500), /publish/i],
  ])('says why it failed: %s', async (_name, error, message) => {
    api.save.mockResolvedValue({});
    api.setStatus.mockImplementation((_input: unknown, options: { onError: (err: unknown) => void }) => options.onError(error));
    const user = mount({ triggers: [{ type: 'webhook' }], steps: [http('one', 'X-One', 'plain')] });
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await vi.waitFor(() => expect(api.toastError).toHaveBeenCalledWith(expect.stringMatching(message)));
    expect(api.setStatus).toHaveBeenCalledWith({ id: 'wf_1', status: 'active' }, expect.anything());
  });
});

describe('Saving an active workflow', () => {
  it('names what the server refused, such as a workflow it runs after that was deleted', async () => {
    api.save.mockRejectedValue(
      new ApiError('No', 400, {
        error: { code: 'BAD_REQUEST', details: { reason: 'weldconnect_unsupported', issues: [{ code: 'unknown_source_workflow' }] } },
      }),
    );
    const user = mount({ triggers: [{ type: 'webhook' }], steps: [http('one', 'X-One', 'plain')] });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(api.toastError).toHaveBeenCalledWith(expect.stringMatching(/no longer exists/)));
  });
});

describe('the checklist beside a sequence', () => {
  it('speaks of a sequence and says that there are no steps yet', () => {
    mount({}, { triggerLocked: true });
    expect(screen.getAllByText('Make sure all issues are resolved before launching').length).toBeGreaterThan(0);
    expect(screen.getAllByText('There are no steps yet. Add the first step.').length).toBeGreaterThan(0);
    expect(screen.queryByText('Learn how to set up workflows')).not.toBeInTheDocument();
  });
});
