import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { SlidesController } from './model/slides-controller';
import { EditorEnvContext, type EditorEnv } from './editor-env';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import { MenuBar, type MenuActions } from './menubar';

const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

const env = { resolver: { resolve: () => null, subscribe: () => () => undefined, getVersion: () => 0 }, uploadMedia: null, deckId: 'prs_1', preview: false } as unknown as EditorEnv;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

function setup(extra: Partial<MenuActions> = {}) {
  const ctl = new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });
  const actions: MenuActions = { present: vi.fn(), download: vi.fn(), pickPicture: vi.fn(), replacePicture: vi.fn(), ...extra };
  const ui = (): ReactElement => (
    <EditorEnvContext.Provider value={env}>
      <MenuBar controller={ctl} actions={actions} />
    </EditorEnvContext.Provider>
  );
  const result = render(ui());
  return { ctl, user: userEvent.setup(), rerender: () => result.rerender(ui()) };
}

/**
 * A menu entry of any kind: a plain item, one with a check, or one that opens a
 * submenu. A submenu's items are clicked directly (`fireEvent`): moving the
 * pointer there through jsdom's zero-sized boxes leaves Radix's pointer grace
 * area and closes the submenu first.
 */
const item = (name: string) =>
  screen.findByText((_, el) => Boolean(el?.getAttribute('role')?.startsWith('menuitem')) && el?.textContent?.trim() === name);

describe('MenuBar', () => {
  it('has the menus, and no Help menu', () => {
    setup();
    const bar = screen.getByRole('menubar', { name: 'Menu' });
    expect([...bar.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['File', 'Edit', 'View', 'Insert', 'Slide', 'Format', 'Arrange']);
  });

  it('inserts a shape from its group, centred on the slide', async () => {
    const { ctl, user } = setup();
    const before = ctl.topLevel().length;
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.click(await item('Shape'));
    expect(screen.getByText('Shapes')).toBeTruthy();
    fireEvent.click(await item('Rectangle'));

    expect(ctl.topLevel()).toHaveLength(before + 1);
    const shape = ctl.single!;
    expect(shape).toMatchObject({ type: 'shape', geometry: 'rect', w: 220, h: 140 });
    expect(shape.x + shape.w / 2).toBe(ctl.p.props.width / 2);
    expect(ctl.editing).toBeNull();
  });

  it('inserts a line across the middle of the slide', async () => {
    const { ctl, user } = setup();
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    await user.click(await item('Line'));
    fireEvent.click(await item('Arrow'));

    expect(ctl.single).toMatchObject({ type: 'connector', x: ctl.p.props.width / 2 - 100, y: ctl.p.props.height / 2, w: 200 });
  });

  it('keeps shapes and lines out of reach in a read-only deck', async () => {
    const { ctl, user, rerender } = setup();
    ctl.setReadOnly(true);
    rerender();
    await user.click(screen.getByRole('button', { name: 'Insert' }));
    expect((await item('Shape')).getAttribute('data-disabled')).toBe('');
    expect((await item('Line')).getAttribute('data-disabled')).toBe('');
  });

  it('zooms to a level and back to fit', async () => {
    const { ctl, user } = setup();
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await item('Zoom'));
    fireEvent.click(await item('50%'));
    expect(ctl.zoom).toBe(0.5);

    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await item('Zoom'));
    expect((await item('50%')).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(await item('Fit to window'));
    expect(ctl.zoom).toBe('fit');
  });

  it('opens comments where the deck has them', async () => {
    const { ctl, user, rerender } = setup();
    await user.click(screen.getByRole('button', { name: 'View' }));
    expect(screen.queryByRole('menuitemcheckbox', { name: 'Comments' })).toBeNull();
    await user.keyboard('{Escape}');

    ctl.commentsAvailable = true;
    rerender();
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await item('Comments'));
    expect(ctl.panel).toBe('comments');
  });

  it('opens the slide strip on a narrow screen only', async () => {
    const toggleSlides = vi.fn();
    const { user } = setup({ toggleSlides });
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await item('Slides'));
    expect(toggleSlides).toHaveBeenCalledOnce();
  });

  it('has no slide strip entry where the strip shows anyway', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'View' }));
    await item('Zoom');
    expect(screen.queryByRole('menuitem', { name: 'Slides' })).toBeNull();
  });
});
