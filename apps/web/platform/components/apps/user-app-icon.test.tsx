import { describe, expect, it } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { UserAppIcon, userAppIconSrc } from './user-app-icon';

describe('userAppIconSrc', () => {
  it('serves an icon the app ships from the API origin', () => {
    expect(userAppIconSrc('/public/user-apps/weldcoach/_icon/uav_1', 'https://api.weldsuite.eu')).toBe(
      'https://api.weldsuite.eu/public/user-apps/weldcoach/_icon/uav_1',
    );
  });

  it('keeps a logo URL as it is', () => {
    expect(userAppIconSrc('https://cdn.example.com/logo.png', 'https://api.weldsuite.eu')).toBe(
      'https://cdn.example.com/logo.png',
    );
    expect(userAppIconSrc('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
  });

  it('keeps the path when the API base is not a URL', () => {
    expect(userAppIconSrc('/public/user-apps/weldcoach/_icon/uav_1', 'not a url')).toBe(
      '/public/user-apps/weldcoach/_icon/uav_1',
    );
  });

  it('has no image for a Lucide name or no icon', () => {
    expect(userAppIconSrc('Dumbbell')).toBeNull();
    expect(userAppIconSrc('')).toBeNull();
    expect(userAppIconSrc(undefined)).toBeNull();
  });
});

describe('UserAppIcon', () => {
  it('draws the image, and the puzzle piece once it fails to load', () => {
    const { container } = render(<UserAppIcon icon="https://cdn.example.com/logo.png" />);
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('https://cdn.example.com/logo.png');
    fireEvent.error(image as HTMLImageElement);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('draws the Lucide icon an app names, and the puzzle piece without one', async () => {
    const named = render(<UserAppIcon icon="Dumbbell" />);
    expect(named.container.querySelector('img')).toBeNull();
    await waitFor(() => expect(named.container.querySelector('svg')).not.toBeNull());
    const none = render(<UserAppIcon icon={null} />);
    expect(none.container.querySelector('svg')).not.toBeNull();
  });
});
