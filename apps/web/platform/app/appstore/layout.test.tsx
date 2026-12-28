import { expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const setModuleInfo = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/mobile-nav-context', () => ({ useMobileNavActions: () => ({ setModuleInfo }) }));

import AppStoreLayout from './layout';

it("names the App Store in the phone's top bar while it is open", () => {
  const { unmount } = render(
    <I18nProvider initialLanguage="en">
      <AppStoreLayout>apps</AppStoreLayout>
    </I18nProvider>,
  );
  expect(screen.getByText('apps')).toBeInTheDocument();
  expect(setModuleInfo).toHaveBeenLastCalledWith(expect.objectContaining({ name: en.navigation.appStore }));
  unmount();
  expect(setModuleInfo).toHaveBeenLastCalledWith(null);
});
