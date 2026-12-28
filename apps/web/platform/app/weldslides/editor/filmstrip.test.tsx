import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { newPresentation } from '@weldsuite/slides-engine';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
// The thumbnails need a canvas.
vi.mock('@weldsuite/slides-renderer', () => ({ SlideView: () => null, useSlideDisplay: () => null, slideMeasurer: () => null }));

import { EditorEnvContext, type EditorEnv } from './editor-env';
import { Filmstrip } from './filmstrip';
import { SlidesController } from './model/slides-controller';

const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

/** Three slides, the first one open. */
function setup() {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { userId: 'u1' });
  ctl.addSlide();
  ctl.addSlide();
  const ids = ctl.slides().map((s) => s.id);
  ctl.goToSlide(ids[0]!);
  render(
    <EditorEnvContext.Provider value={env}>
      <Filmstrip controller={ctl} />
    </EditorEnvContext.Provider>,
  );
  return { ctl, ids };
}

describe('the slide menu in the filmstrip', () => {
  it('deletes the slide that was right-clicked, not the open one', async () => {
    const { ctl, ids } = setup();
    fireEvent.contextMenu(screen.getAllByRole('option')[2]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete slide' }));
    expect(ctl.slides().map((s) => s.id)).toEqual([ids[0], ids[1]]);
  });

  it('works on all selected slides when one of them was right-clicked', async () => {
    const { ctl, ids } = setup();
    ctl.goToSlide(ids[1]!, { extend: true });
    fireEvent.contextMenu(screen.getAllByRole('option')[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete slide' }));
    expect(ctl.slides().map((s) => s.id)).toEqual([ids[2]]);
  });
});
