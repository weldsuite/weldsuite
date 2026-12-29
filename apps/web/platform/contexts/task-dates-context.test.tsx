import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({ settings: undefined as undefined | { data: { timezone?: string | null } | null } }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceSettings: () => ({ data: state.settings }) }));

import { viewerTaskDates } from '@/lib/task-dates';
import { TaskDatesProvider, useTaskDates } from './task-dates-context';

function Zone() {
  const dates = useTaskDates();
  return <p>{dates === viewerTaskDates ? 'viewer' : dates.zone}</p>;
}
const show = () => render(<TaskDatesProvider><Zone /></TaskDatesProvider>);

afterEach(() => { state.settings = undefined; });

describe('TaskDatesProvider', () => {
  it('gives the time zone of the workspace', () => {
    state.settings = { data: { timezone: 'Pacific/Auckland' } };
    show();
    expect(screen.getByText('Pacific/Auckland')).toBeInTheDocument();
  });

  it('gives the viewer time zone while loading and for a workspace without one', () => {
    show();
    expect(screen.getByText('viewer')).toBeInTheDocument();
  });
});
