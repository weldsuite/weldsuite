import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Photo } from '@weldsuite/app-api-client/schemas/photos';

const mutateAsync = vi.fn(() => Promise.resolve());

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/hooks/queries/use-photo-queries', () => ({ usePhotoMutations: () => ({ update: { mutateAsync } }) }));
vi.mock('@/app/welddrive/components/drive-file-card', () => ({ formatFileSize: () => '1 MB' }));
vi.mock('../lib/photo-dates', () => ({ takenLabel: () => 'Dec 24' }));

import { PhotoInfo } from './photo-info';

const photo = {
  id: 'pho_1', name: 'beach.jpg', isMine: true, deletedAt: null, description: null, takenAt: '2026-12-24T20:15:00.000Z',
  width: 10, height: 10, fileSize: 1, camera: null, latitude: null, longitude: null,
} as unknown as Photo;

describe('a photo\'s description', () => {
  beforeEach(() => mutateAsync.mockClear());

  it('is saved when the photo closes while it is being typed', () => {
    const { unmount } = render(<PhotoInfo photo={photo} />);
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'At the beach' } });
    expect(mutateAsync).not.toHaveBeenCalled();
    unmount();
    expect(mutateAsync).toHaveBeenCalledExactlyOnceWith({ id: 'pho_1', input: { description: 'At the beach' } });
  });

  it('is not saved twice, nor when nothing changed', () => {
    const { unmount } = render(<PhotoInfo photo={photo} />);
    const field = screen.getByLabelText('Description');
    fireEvent.change(field, { target: { value: 'Sea' } });
    fireEvent.blur(field);
    unmount();
    expect(mutateAsync).toHaveBeenCalledTimes(1);

    mutateAsync.mockClear();
    render(<PhotoInfo photo={photo} />).unmount();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
