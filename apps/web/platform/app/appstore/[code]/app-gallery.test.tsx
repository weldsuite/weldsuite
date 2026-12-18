import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';
import { AppGallery } from './app-gallery';

const app = (screenshots: AvailableApp['screenshots']): AvailableApp => ({
  code: 'weldcrm',
  name: 'WeldCRM',
  description: '',
  icon: '',
  category: 'sales',
  provider: 'WeldSuite',
  verified: true,
  isInstalled: false,
  screenshots,
});

const shots = [
  { url: '/assets/app-store/weldcrm/1.webp', altText: 'The pipeline' },
  { url: '/assets/app-store/weldcrm/2.webp', altText: 'A deal' },
  { url: '/assets/app-store/weldcrm/3.webp', altText: '' },
];

const largeImage = (container: HTMLElement) => container.querySelector('img[fetchpriority="high"]');

describe('AppGallery', () => {
  it('shows the first picture large, and the one picked from the thumbnails', () => {
    const { container } = render(<AppGallery app={app(shots)} largeIcon={<span />} smallIcon={<span />} />);
    expect(largeImage(container)).toHaveAttribute('src', '/assets/app-store/weldcrm/1.webp');

    fireEvent.click(screen.getByRole('button', { name: 'A deal 2' }));
    expect(largeImage(container)).toHaveAttribute('src', '/assets/app-store/weldcrm/2.webp');
    expect(screen.getByRole('button', { name: 'A deal 2' })).toHaveAttribute('aria-pressed', 'true');
  });

  it("describes a picture without alt text by the app's name", () => {
    render(<AppGallery app={app(shots)} largeIcon={<span />} smallIcon={<span />} />);
    expect(screen.getByRole('button', { name: 'WeldCRM 3' })).toBeInTheDocument();
  });

  it('shows the app icon on three placeholders when the app has no pictures', () => {
    const { container } = render(
      <AppGallery app={app([])} largeIcon={<span data-testid="large-icon" />} smallIcon={<span data-testid="small-icon" />} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByTestId('large-icon')).toBeInTheDocument();
    expect(screen.getAllByTestId('small-icon')).toHaveLength(3);
  });
});
