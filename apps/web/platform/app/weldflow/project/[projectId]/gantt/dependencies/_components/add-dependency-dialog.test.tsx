import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ProjectSchedule } from '@weldsuite/app-api-client/domains/project-schedule';

const create = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-project-schedule-queries', () => ({ useCreateTaskDependency: () => ({ mutateAsync: create, isPending: false }) }));

import { AddDependencyDialog } from './add-dependency-dialog';

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.scrollIntoView ??= () => undefined;
});

async function choose(name: string | RegExp, option: string | RegExp) {
  fireEvent.keyDown(screen.getByRole('combobox', { name }), { key: 'Enter' });
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
}

const schedule = {
  tasks: [
    { id: 't1', number: 118, title: 'Review copy', status: 'todo' },
    { id: 't2', number: 119, title: 'Design page', status: 'todo' },
    { id: 't3', number: null, title: 'Old idea', status: 'cancelled' },
  ],
  dependencies: [],
} as unknown as ProjectSchedule;
const onOpenChange = vi.fn();

beforeEach(() => {
  onOpenChange.mockReset();
  create.mockReset().mockResolvedValue({});
  render(
    <I18nProvider initialLanguage="en">
      <AddDependencyDialog open onOpenChange={onOpenChange} projectId="prj_1" schedule={schedule} />
    </I18nProvider>,
  );
});

const add = () => screen.getByRole('button', { name: 'Add dependency' });

describe('AddDependencyDialog', () => {
  it('links the two tasks that are picked, by type', async () => {
    expect(add()).toBeDisabled();
    await choose(/Waits for/, /Review copy/);
    await choose(/Task that waits/, /Design page/);
    await choose(/Type/, /Start to start/);
    fireEvent.click(add());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(create).toHaveBeenCalledWith({ predecessorId: 't1', successorId: 't2', type: 'ss', lagDays: 0 });
  });

  it('refuses a task that waits for itself', async () => {
    await choose(/Waits for/, /Review copy/);
    await choose(/Task that waits/, /Review copy/);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(add()).toBeDisabled();
  });
});
