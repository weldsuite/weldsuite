import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRef, type ReactNode } from 'react';
import { render, screen } from '@testing-library/react';

const avatar = vi.hoisted(() => ({ resolve: vi.fn() }));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: avatar.resolve }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ userId: 'user_me' }) }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@weldsuite/ui/components/avatar', () => ({
  Avatar: ({ children }: { children: ReactNode }) => <div data-testid="avatar">{children}</div>,
  AvatarImage: ({ src, alt }: { src: string; alt?: string }) => <img src={src} alt={alt ?? ''} />,
  AvatarFallback: ({ children }: { children: ReactNode }) => <span data-testid="fallback">{children}</span>,
}));

import { ProfileSection } from './profile-section';
import type { ProfileData } from './profile-section';

const profile: ProfileData = {
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  nickname: '',
  phone: '',
  jobTitle: '',
  bio: '',
  timezone: 'Europe/Amsterdam',
  avatar: 'https://cdn.test/old.png',
};

function renderSection() {
  return render(
    <ProfileSection
      profileData={profile}
      profileChanged={false}
      loading={false}
      fileInputRef={createRef<HTMLInputElement>()}
      onProfileChange={vi.fn()}
      onProfileSave={vi.fn()}
      onProfileCancel={vi.fn()}
      onAvatarUpload={vi.fn()}
    />,
  );
}

beforeEach(() => {
  avatar.resolve.mockReset();
});

describe('ProfileSection', () => {
  it("shows the signed-in user's own picture, the one teammates see", () => {
    avatar.resolve.mockReturnValue('https://cdn.test/me.png');
    renderSection();

    expect(avatar.resolve).toHaveBeenCalledWith('user_me', 'https://cdn.test/old.png', 'ada@example.com');
    expect(screen.getByRole('img', { name: 'sweep.settings.profile.avatarAlt' })).toHaveAttribute('src', 'https://cdn.test/me.png');
  });

  it('shows the same initials as everywhere else without a picture', () => {
    avatar.resolve.mockReturnValue(undefined);
    renderSection();
    expect(screen.getByTestId('fallback')).toHaveTextContent('AL');
  });
});
