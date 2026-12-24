import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: { common: { actions: { openMenu: 'Open menu' } }, welddrive: { share: { restrictedBadge: 'Restricted' } } } }),
}));

import { DriveFileCard, formatFileSize } from './drive-file-card';
import { fitImage } from './image-preview';

const file = { id: 'f1', name: 'Offer.pdf', fileType: 'pdf', source: 'drive', isStarred: false } as UnifiedFile;

afterEach(cleanup);

describe('DriveFileCard', () => {
  const setup = () => {
    const onSelect = vi.fn();
    const onOpen = vi.fn();
    render(<DriveFileCard file={file} onSelect={onSelect} onOpen={onOpen} menu={null} />);
    return { onSelect, onOpen, card: screen.getByRole('button', { name: 'Offer.pdf' }) };
  };

  it('selects on a click or Space, opens on a double-click or Enter', () => {
    const { onSelect, onOpen, card } = setup();
    fireEvent.click(card);
    fireEvent.keyDown(card, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.doubleClick(card);
    fireEvent.keyDown(card, { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('leaves the card alone when its menu button is used', () => {
    const { onSelect, onOpen } = setup();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    fireEvent.keyDown(menu, { key: 'Enter' });
    fireEvent.doubleClick(menu);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('formatFileSize', () => {
  it('has a unit for every size', () => {
    expect(formatFileSize(0)).toBe('0 B');
    expect(formatFileSize(2.2e12)).toBe('2 TB');
    expect(formatFileSize(5e18)).toBe('4440.9 PB');
  });
});

describe('fitImage', () => {
  const frame = { width: 800, height: 400 };

  it('scales a big image down to the window and leaves a small one its own size', () => {
    expect(fitImage({ width: 1600, height: 1600 }, frame, 0)).toEqual({ width: 400, height: 400 });
    expect(fitImage({ width: 100, height: 50 }, frame, 0)).toEqual({ width: 100, height: 50 });
  });

  it('fits an image on its side by the side it lies on', () => {
    expect(fitImage({ width: 1600, height: 400 }, frame, 90)).toEqual({ width: 400, height: 100 });
  });
});
