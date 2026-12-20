import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { DeviceIcon, type DeviceIconList } from './device-icon';

const iconOf = (list: DeviceIconList, value: string) => {
  const { container, unmount } = render(<DeviceIcon list={list} value={value} />);
  const shown = container.querySelector('[data-device-icon]')?.getAttribute('data-device-icon');
  unmount();
  return shown;
};

describe('DeviceIcon', () => {
  it('draws a device for each device type and screen size', () => {
    expect(['desktop', 'mobile', 'tablet'].map((v) => iconOf('devices', v))).toEqual(['desktop', 'mobile', 'tablet']);
    expect(['mobile', 'tablet', 'laptop', 'desktop', 'wide'].map((v) => iconOf('screenSizes', v))).toEqual(['mobile', 'tablet', 'laptop', 'desktop', 'wide']);
  });

  it('shows the brand of each browser and system the collector names', () => {
    expect(['Chrome', 'Safari', 'Firefox', 'Edge', 'Opera', 'Vivaldi', 'DuckDuckGo', 'Internet Explorer'].map((v) => iconOf('browsers', v))).toEqual([
      'chrome',
      'safari',
      'firefox',
      'edge',
      'opera',
      'vivaldi',
      'duckduckgo',
      'internetexplorer',
    ]);
    expect(['Windows', 'Windows Phone', 'macOS', 'iOS', 'Android', 'Linux', 'ChromeOS'].map((v) => iconOf('operatingSystems', v))).toEqual([
      'windows',
      'windows',
      'apple',
      'apple',
      'android',
      'linux',
      'chrome',
    ]);
  });

  it('draws Chrome in its colours', () => {
    const { container } = render(<DeviceIcon list="browsers" value="Chrome" />);
    expect([...container.querySelectorAll('path')].map((path) => path.getAttribute('fill'))).toEqual(['#EA4335', '#34A853', '#FBBC05', '#FFFFFF', '#4285F4']);
  });

  it('gives a browser without a mark a letter tile, and an unknown value an empty slot', () => {
    const { container } = render(<DeviceIcon list="browsers" value="Samsung Internet" />);
    expect(container.textContent).toBe('S');
    expect(iconOf('browsers', '')).toBe('none');
    expect(iconOf('devices', '')).toBe('none');
    expect(iconOf('screenSizes', '(unknown)')).toBe('none');
    expect(iconOf('operatingSystems', 'constructor')).toBe('letter');
  });
});
