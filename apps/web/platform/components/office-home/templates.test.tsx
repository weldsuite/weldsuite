import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FileText } from 'lucide-react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({ denied: [] as string[] }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !state.denied.includes(permission) }));
vi.mock('@/lib/i18n/provider', async () => {
  const locale = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale.en, language: 'en' }) };
});

import type { OfficeApp } from './office-app';
import { OfficeTemplatesPage, type OfficeTemplate } from './templates';

const picked = vi.fn();
const blank = vi.fn();
const app: OfficeApp = {
  key: 'weldboard',
  resource: 'boards',
  icon: FileText,
  illustration: null,
  useTexts: () => ({ ...en.weldboard.home, create: 'New board' }),
  useEveryFile: vi.fn(),
  useActions: () => ({}),
  useCreateBlank: () => blank,
};
const template = (name: string, category: string, keywords?: string): OfficeTemplate => ({ id: name, name, category, keywords, picture: (size) => size, onPick: () => picked(name) });
const sections = [{ templates: [template('Retrospective', 'meetings', 'Look back on a sprint'), template('Flowchart', 'diagrams')] }, { title: 'Your team’s templates', templates: [template('Our sprint', 'other')] }];
const categories = { label: 'Category', options: [{ value: 'meetings', label: 'Meetings' }, { value: 'diagrams', label: 'Diagrams' }] };
const cards = () => screen.queryAllByRole('button').map((b) => b.textContent).filter((text) => ['Retrospective', 'Flowchart', 'Our sprint'].some((name) => text?.endsWith(name)));

beforeEach(() => {
  state.denied = [];
  vi.clearAllMocks();
});

async function search(text: string) {
  const user = userEvent.setup();
  const open = screen.queryByRole('button', { name: /search/i });
  if (open) await user.click(open);
  fireEvent.change(screen.getAllByPlaceholderText('Search templates')[0]!, { target: { value: text } });
}

describe('OfficeTemplatesPage', () => {
  it('shows every template large, a section with a title under it, and starts one', () => {
    render(<OfficeTemplatesPage app={app} sections={sections} />);
    expect(cards()).toEqual(['pageRetrospective', 'pageFlowchart', 'pageOur sprint']);
    expect(screen.getByRole('heading', { name: 'Your team’s templates' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Flowchart' }));
    expect(picked.mock.calls).toEqual([['Flowchart']]);
    fireEvent.click(screen.getByRole('button', { name: 'New board' }));
    expect(blank).toHaveBeenCalledOnce();
  });

  it('finds them by name and by what they are about, and says when there are none', async () => {
    render(<OfficeTemplatesPage app={app} sections={sections} />);
    await search(' SPRINT ');
    expect(cards()).toEqual(['pageRetrospective', 'pageOur sprint']);
    await search('zzz');
    expect(cards()).toEqual([]);
    expect(screen.getByText('No templates found')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('has the Filter button only where there are kinds of them', () => {
    const { rerender } = render(<OfficeTemplatesPage app={app} sections={sections} />);
    expect(screen.queryByRole('button', { name: /filter/i })).toBeNull();
    rerender(<OfficeTemplatesPage app={app} sections={sections} categories={categories} />);
    expect(screen.getByRole('button', { name: /filter/i })).toBeTruthy();
  });

  it('only shows them to someone who may not make files', () => {
    state.denied = ['boards:create'];
    render(<OfficeTemplatesPage app={app} sections={sections} />);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Flowchart' }).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'New board' })).toBeNull();
  });
});
