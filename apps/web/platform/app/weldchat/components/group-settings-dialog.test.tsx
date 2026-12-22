import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { describe, expect, it, vi } from 'vitest';

const muteChannel = vi.hoisted(() => vi.fn());

vi.mock('@/lib/i18n/provider', async () => {
  const { en: t } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/hooks/queries/use-settings-queries', () => {
  const prefs = { uiPreferences: {} };
  return {
    useUserPreferences: () => ({ data: prefs }),
    useUpdateUserPreferences: () => ({ mutate: vi.fn(), isPending: false }),
  };
});
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useMuteChannel: () => ({ mutate: muteChannel }),
  useUpdateChannel: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { GroupSettingsDialog, type GroupSettingsTarget } from './group-settings-dialog';

const labels = en.weldchat.groupSettings;

function open(groupKey: string) {
  const target: GroupSettingsTarget = {
    groupKey,
    groupLabel: 'general',
    channels: [{ id: 'ch_1', name: 'general', isMuted: false }],
  };
  render(<GroupSettingsDialog open onOpenChange={vi.fn()} target={target} />);
}

const page = (name: string) => screen.queryByRole('button', { name });

describe('GroupSettingsDialog', () => {
  it('has no Advanced page for one channel, which has nothing to reset', () => {
    open('channel:ch_1');
    expect(page(labels.nav.general)).toBeTruthy();
    expect(page(labels.nav.notifications)).toBeTruthy();
    expect(page(labels.nav.advanced)).toBeNull();
  });

  it('mutes one channel from its Notifications page', () => {
    open('channel:ch_1');
    fireEvent.click(page(labels.nav.notifications)!);
    fireEvent.click(screen.getByRole('switch', { name: labels.notifications.muteThisConversation }));
    expect(muteChannel).toHaveBeenCalledWith({ channelId: 'ch_1', mute: true }, expect.anything());
  });

  it('keeps Advanced for a group, and offers only the mute list under Notifications', () => {
    open('section:default');
    expect(page(labels.nav.advanced)).toBeTruthy();
    fireEvent.click(page(labels.nav.notifications)!);
    expect(screen.getByText(labels.notifications.perChannel)).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
