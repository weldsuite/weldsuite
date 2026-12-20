import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import type { ModuleSidebarConfig } from './module-sidebar-configs';
import { buildUserAppSidebarConfig } from './user-app-sidebar';

type Translations = Parameters<ModuleSidebarConfig['getMenuItems']>[0];
const t = { navigation: { home: 'Home' } } as unknown as Translations;

describe('buildUserAppSidebarConfig', () => {
  it('shows the image an app ships as its mark, served by the API', () => {
    const config = buildUserAppSidebarConfig({
      appCode: 'weldcoach',
      name: 'WeldCoach',
      icon: '/public/user-apps/weldcoach/_icon/uav_1',
    });
    expect(config.appLogo?.iconLight).toMatch(/^https?:\/\/[^/]+\/public\/user-apps\/weldcoach\/_icon\/uav_1$/);
    expect(config.appLogo?.iconDark).toBe(config.appLogo?.iconLight);

    const Mark = config.appIcon;
    const { container } = render(<Mark className="h-5 w-5" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(config.appLogo?.iconLight);

    // The home item of an app without navigation can't use an image.
    const [group] = config.getMenuItems(t);
    expect(group.items).toHaveLength(1);
    expect(group.items[0].href).toContain('/apps/weldcoach');
  });

  it('draws the Lucide icon an app names', async () => {
    const config = buildUserAppSidebarConfig({ appCode: 'weldcoach', name: 'WeldCoach', icon: 'Dumbbell' });
    expect(config.appLogo).toBeUndefined();
    const Mark = config.appIcon;
    const { container } = render(<Mark className="h-5 w-5" />);
    expect(container.querySelector('img')).toBeNull();
    await waitFor(() => expect(container.querySelector('svg')).not.toBeNull());
  });
});
