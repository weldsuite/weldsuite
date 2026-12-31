import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), approvals: [] as unknown[], items: [] as unknown[] }));

vi.mock('@/hooks/queries/use-agent-parity-queries', () => ({
  useAgentApprovals: () => ({ data: mocks.approvals }),
  useDecideAgentApproval: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock('@/components/weldagent/work/work-context', () => ({ useWork: () => ({ items: mocks.items }) }));

import { ApprovalBar } from './approval-bar';

const texts = en.common.agents.detail.approvals;

afterEach(() => {
  cleanup();
  mocks.mutate.mockReset();
});

describe('what an agent asks to do', () => {
  it('names the sheet the chat shows, and lists the cells', () => {
    mocks.items = [{ kind: 'sheet', id: 'sps_1', title: 'Costs' }];
    mocks.approvals = [
      { id: 'apr_1', toolName: 'update_spreadsheet_cells', args: { spreadsheetId: 'sps_1', range: 'B2', values: [['Rent', '', 900]] } },
    ];
    render(<ApprovalBar agentId="agt_1" />);

    const line = screen.getByRole('button', { expanded: false });
    expect(line.textContent).toContain('“Costs”, B2:D2');
    fireEvent.click(line);
    expect(screen.getByText('Rent · — · 900')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: texts.approve }));
    expect(mocks.mutate).toHaveBeenCalledWith({ id: 'apr_1', decision: 'approved' }, expect.anything());
  });
});
