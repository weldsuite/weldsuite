import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { NewFileStrip } from '@/components/office-home/new-file-strip';

const create = vi.hoisted(() => vi.fn());
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/lib/i18n/use-preferred-date-time', () => ({ usePreferredDateTime: () => ({ date: () => '30 December 2026' }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./store/use-doc-store', () => ({ useDocMutations: () => ({ create: { isPending: false, mutateAsync: create } }), useEveryDoc: vi.fn() }));

import { TemplateStripCards } from '@/components/office-home/templates';
import { TEMPLATES } from './templates';
import { useDocTemplates } from './use-doc-templates';

function Cards() {
  return <TemplateStripCards templates={useDocTemplates()} />;
}

function renderStrip() {
  render(
    <NewFileStrip title="Start a new document" titleHidden blankLabel="Blank document" importLabel="Import a file" importHint=".docx" accept=".docx" onBlank={vi.fn()} onImport={vi.fn()}>
      <Cards />
    </NewFileStrip>,
  );
  const row = screen.getByRole('button', { name: /Blank document/ }).parentElement!;
  return within(row).getAllByRole('button');
}

// jsdom draws nothing: the cards then have an empty page.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  create.mockReset().mockResolvedValue({ id: 'doc_new' });
});

describe('the document templates in the start strip', () => {
  it('follow Blank document and Import a file in the same row', () => {
    const cards = renderStrip();
    expect(cards).toHaveLength(2 + TEMPLATES.length);
    expect(cards[0]!.textContent).toContain('Blank document');
    expect(cards[1]!.textContent).toContain('Import a file');
    expect(screen.getByRole('button', { name: 'Meeting notes' })).toBe(cards[2]);
  });

  it('start a document with the template’s name and content', () => {
    fireEvent.click(renderStrip()[2]!);
    expect(create).toHaveBeenCalledTimes(1);
    const [{ name, snapshot }] = create.mock.calls[0]!;
    expect(name).toBe('Meeting notes');
    expect(JSON.stringify(snapshot)).toContain('30 December 2026');
  });

  it('show no heading, and keep it as the strip’s name', () => {
    renderStrip();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByRole('region', { name: 'Start a new document' })).toBeTruthy();
  });
});
