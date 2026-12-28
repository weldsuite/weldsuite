/** On a phone the step panel opens over the canvas instead of always covering it (TASK-924). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const screenSize = vi.hoisted(() => ({ wide: false }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => screenSize.wide }));
vi.mock('@/lib/router', () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/hooks/queries/use-automation-queries', () => ({ useUpdateTemplate: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock('@/components/workflow-editor/components/action-config-form', () => ({ ActionConfigForm: () => 'step form' }));
vi.mock('@weldsuite/ui/components/workflow-canvas', () => ({
  WorkflowCanvas: ({ steps, onSelectStep, onAddStep }: { steps: { name: string }[]; onSelectStep: (i: number) => void; onAddStep: () => void }) => (
    <>
      {steps.map((step, i) => <button key={step.name} onClick={() => onSelectStep(i)}>{`node ${step.name}`}</button>)}
      <button onClick={() => onAddStep()}>plus</button>
    </>
  ),
}));

import { TemplateEditorClient } from './template-editor-client';

const HINT = 'Select a step to edit or click + to add a new step';
const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <TemplateEditorClient template={{ id: 't1', name: 'Welcome', steps: [{ id: 's1', type: 'delay', name: 'Wait' }] }} />
    </I18nProvider>,
  );

beforeEach(() => {
  screenSize.wide = false;
});

describe('TemplateEditorClient', () => {
  it('shows only the canvas on a phone, and a step over it once it is picked', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(HINT)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'node Wait' }));
    expect(screen.getByRole('dialog', { name: 'Step settings' })).toHaveTextContent('step form');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens the steps to add over the canvas on a phone', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'plus' }));
    expect(screen.getByRole('dialog', { name: 'Add Step' })).toBeInTheDocument();
  });

  it('keeps the panel beside the canvas on a wide screen', async () => {
    screenSize.wide = true;
    const user = userEvent.setup();
    mount();
    expect(screen.getByText(HINT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'node Wait' }));
    expect(screen.getByText('step form')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
