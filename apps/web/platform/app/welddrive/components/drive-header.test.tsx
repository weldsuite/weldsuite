import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const shown = vi.hoisted(() => ({ pathname: '', segments: [] as { label: string }[] }));

vi.mock('@/lib/router', () => ({ usePathname: () => shown.pathname }));
vi.mock('@/components/breadcrumb-header', () => ({
  BreadcrumbHeader: ({ segments }: { segments: { label: string }[] }) => {
    shown.segments = segments;
    return null;
  },
}));

import { DriveHeader } from './drive-header';

describe('DriveHeader', () => {
  it.each([
    ['/welddrive', []],
    ['/welddrive/all-files', [en.navigation.moduleSidebar.welddrive.allFiles]],
    ['/welddrive/shared', [en.navigation.moduleSidebar.welddrive.sharedWithMe]],
  ])('names %s as the sidebar does', (pathname, names) => {
    shown.pathname = pathname;
    render(<DriveHeader />);
    expect(shown.segments.map((s) => s.label)).toEqual([en.welddrive.header.drive, ...names]);
  });
});
