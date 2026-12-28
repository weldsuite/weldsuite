import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({ phone: { is: false } }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => phone.is }));
vi.mock('@/components/wysiwyg-editor/wysiwyg-editor', () => ({
  DefaultToolbar: () => <div>tools</div>,
  WysiwygEditor: ({ renderToolbar }: { renderToolbar: (props: object) => React.ReactNode }) => <div>{renderToolbar({})}</div>,
}));

import { DocumentEditorPage } from './document-editor-page';

const page = () =>
  render(<DocumentEditorPage toolbarRight={<button type="button">Save</button>} sidePanel={<p>The settings</p>} sidePanelLabel="Article settings" />);

beforeEach(() => {
  phone.is = false;
});

it('shows the side panel beside the text on a wide screen', () => {
  page();
  expect(screen.getByText('The settings')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Article settings' })).toBeNull();
});

it('keeps the side panel behind a button on a phone', () => {
  phone.is = true;
  page();
  expect(screen.queryByText('The settings')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Article settings' }));
  expect(screen.getByRole('dialog', { name: 'Article settings' }).textContent).toContain('The settings');
});
