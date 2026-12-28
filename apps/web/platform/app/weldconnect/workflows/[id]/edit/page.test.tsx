// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

let openId = 'wf_1';
const workflows: Record<string, { id: string; name: string }> = {
  wf_1: { id: 'wf_1', name: 'First workflow' },
  wf_2: { id: 'wf_2', name: 'Second workflow' },
};

vi.mock('@/lib/router', () => ({ useParams: () => ({ id: openId }), Link: () => null }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: null }) }));
vi.mock('@/hooks/use-workflow-editor-data', () => ({
  useWorkflowEditorData: (id: string) => ({ workflow: workflows[id], isLoading: false }),
}));
vi.mock('@/components/editor-wizard-nav', () => ({ EditorWizardNav: () => null }));
vi.mock('@/components/workflow-editor', () => ({
  WorkflowEditorShell: ({ editor }: { editor: (props: object) => React.ReactNode }) => <>{editor({})}</>,
  // Like the real editor: the workflow is copied into state when it opens.
  WorkflowEditorClient: function Editor({ workflow }: { workflow: { name: string } }) {
    const [opened] = useState(workflow);
    return <p>{opened.name}</p>;
  },
}));

import { I18nProvider } from '@weldsuite/i18n/provider';
import WorkflowEditPage from './page';

const page = () => (
  <I18nProvider initialLanguage="en">
    <WorkflowEditPage />
  </I18nProvider>
);

describe('WorkflowEditPage', () => {
  afterEach(cleanup);

  it('shows the other workflow when going straight from one to the next', () => {
    openId = 'wf_1';
    const { rerender } = render(page());
    expect(screen.getByText('First workflow')).toBeTruthy();

    openId = 'wf_2';
    rerender(page());
    expect(screen.getByText('Second workflow')).toBeTruthy();
  });
});
