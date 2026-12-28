import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { PhaseSummary, ScheduleDeliverable } from '@weldsuite/app-api-client/domains/project-schedule';

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), reorder: vi.fn() }));
vi.mock('@/hooks/queries/use-project-schedule-queries', () => ({
  useCreatePhase: () => ({ mutateAsync: api.create }),
  useUpdatePhase: () => ({ mutateAsync: api.update }),
  useDeletePhase: () => ({ mutateAsync: api.remove }),
  useReorderPhases: () => ({ mutateAsync: api.reorder }),
  useCreateTaskDependency: () => ({ mutateAsync: vi.fn() }),
}));

import { PhaseEditor } from './phase-editor';

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.scrollIntoView ??= () => undefined;
});

async function choose(name: string | RegExp, option: string | RegExp) {
  fireEvent.keyDown(screen.getByRole('combobox', { name }), { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
}

const phase = {
  id: 'ph_1',
  name: 'Design',
  status: 'active',
  plannedStart: '2026-12-01T00:00:00.000Z',
  plannedEnd: '2026-12-20T00:00:00.000Z',
  gateCriteria: [{ manual: 'Security review signed' }],
  gateRequestedAt: null,
} as unknown as PhaseSummary;
const deliverable = { id: 'dl_1', code: 'D1', title: 'Homepage' } as ScheduleDeliverable;
const onOpenChange = vi.fn();

function show() {
  render(
    <I18nProvider initialLanguage="en">
      <PhaseEditor open onOpenChange={onOpenChange} projectId="prj_1" phases={[phase]} deliverables={[deliverable]} decisions={[{ id: 'dec_1', label: 'Pick a host' }]} />
    </I18nProvider>,
  );
}

const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }));

beforeEach(() => {
  onOpenChange.mockReset();
  Object.values(api).forEach((fn) => fn.mockReset().mockResolvedValue({ data: { id: 'ph_2' } }));
});

describe('PhaseEditor, the criteria of a gate', () => {
  it.each([
    [/accepted/i, 'Deliverable', 'D1 Homepage', { key: 'deliverable_accepted', params: { deliverableId: 'dl_1' } }],
    [/decision/i, 'Decision', 'Pick a host', { key: 'decision_decided', params: { decisionId: 'dec_1' } }],
  ])('saves the kind that is picked with what it is about (%s)', async (kind, field, option, criterion) => {
    show();
    await choose('Gate criteria', kind);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await choose(field, option);
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.update).toHaveBeenCalledWith({ id: 'ph_1', data: { gateCriteria: [criterion] } });
  });

  it('saves the risk band', async () => {
    show();
    await choose('Gate criteria', /risk/i);
    await choose(/band/i, /critical/i);
    save();
    await waitFor(() => expect(api.update).toHaveBeenCalledWith({ id: 'ph_1', data: { gateCriteria: [expect.objectContaining({ key: 'no_open_risk_above' })] } }));
  });

  it('saves nothing when nothing changed', async () => {
    show();
    save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.update).not.toHaveBeenCalled();
  });
});
