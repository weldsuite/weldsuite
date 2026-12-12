import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PresentationSummary } from '@weldsuite/app-api-client/schemas/presentations';
import { NewFileStrip } from '@/components/office-home/new-file-strip';

const workspace = vi.hoisted(() => ({ data: undefined as PresentationSummary[] | undefined }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-presentation-queries', () => ({ useWorkspaceTemplates: () => workspace }));

import { TEMPLATES } from './templates';
import { TemplateCards } from './template-gallery';

const sales = {
  id: 'prs_sales',
  name: 'Sales kick-off',
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-02T09:00:00Z',
  canEdit: true,
  isTemplate: true,
  hasThumbnail: false,
} as PresentationSummary;

function renderStrip(workspaceEnabled = true) {
  const handlers = { onBlank: vi.fn(), onImport: vi.fn(), onPick: vi.fn(), onPickWorkspace: vi.fn() };
  render(
    <NewFileStrip title="Start a presentation" blankLabel="Blank presentation" importLabel="Import a file" importHint=".pptx" accept=".pptx" onBlank={handlers.onBlank} onImport={handlers.onImport} wide>
      <TemplateCards onPick={handlers.onPick} onPickWorkspace={handlers.onPickWorkspace} workspaceEnabled={workspaceEnabled} />
    </NewFileStrip>,
  );
  const row = screen.getByRole('button', { name: /Blank presentation/ }).parentElement!;
  return { ...handlers, row, cards: within(row).getAllByRole('button') };
}

beforeEach(() => {
  workspace.data = [sales];
});

describe('TemplateCards in the new-file row', () => {
  it('follows Blank presentation and Import a file in the same row, as 16:9 tiles', () => {
    const { cards } = renderStrip();
    expect(cards[0]!.textContent).toContain('Blank presentation');
    expect(cards[1]!.textContent).toContain('Import a file');
    expect(cards).toHaveLength(2 + TEMPLATES.length + 1);
    expect(cards[0]!.querySelector('.aspect-video')).toBeTruthy();
    expect(cards.at(-1)!.textContent).toContain('Sales kick-off');
  });

  it('starts from a built-in template', () => {
    const { cards, onPick } = renderStrip();
    fireEvent.click(cards[2]!);
    expect(onPick).toHaveBeenCalledWith(TEMPLATES[0]!.id);
  });

  it("starts from one of the workspace's own templates", () => {
    const { onPickWorkspace } = renderStrip();
    fireEvent.click(screen.getByRole('button', { name: /Use this template/ }));
    expect(onPickWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: 'prs_sales', name: 'Sales kick-off', isTemplate: true }));
  });

  it("leaves the workspace's templates out where they can't be used (the preview)", () => {
    const { cards } = renderStrip(false);
    expect(cards).toHaveLength(2 + TEMPLATES.length);
    expect(screen.queryByText('Use this template')).toBeNull();
  });

  it('shows only the built-in templates while the workspace has none, or they are loading', () => {
    workspace.data = undefined;
    const { cards } = renderStrip(true);
    expect(cards).toHaveLength(2 + TEMPLATES.length);
  });

  it('keeps 4:3 tiles in the other apps, and imports the file picked', () => {
    const onImport = vi.fn();
    render(<NewFileStrip title="New" blankLabel="Blank document" blankHint="Empty page" importLabel="Import" importHint=".docx" accept=".docx" onBlank={vi.fn()} onImport={onImport} />);
    const blank = screen.getByRole('button', { name: /Blank document/ });
    expect(blank.querySelector('.aspect-\\[4\\/3\\]')).toBeTruthy();
    expect(blank.textContent).toContain('Empty page');

    const file = new File(['x'], 'notes.docx');
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    expect(onImport).toHaveBeenCalledWith(file);
  });
});
