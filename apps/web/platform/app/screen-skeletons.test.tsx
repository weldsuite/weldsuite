import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import {
  type AnyRoute,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ChatModuleSkeleton } from './weldchat/skeletons';
import { MailModuleSkeleton } from './weldmail/skeletons';
import { SettingsChromeSkeleton } from './settings/skeletons';
import { getContentWrapperClassName } from './settings/content-wrapper';

/*
 * Every screen skeleton (each module's `skeletons.tsx`, see "Every screen has
 * a skeleton" in apps/web/platform/AGENTS.md) renders on its own, with no
 * props and no data, as the router renders a `pendingComponent`: one screen
 * skeleton, announcing loading once.
 */

// The router restores scroll on navigation; jsdom has no scrolling.
beforeAll(() => vi.stubGlobal('scrollTo', vi.fn()));
afterAll(() => vi.unstubAllGlobals());

const modules = import.meta.glob<Record<string, unknown>>('./**/*skeletons.tsx', { eager: true });

/**
 * Renders `Skeleton` as the root of a router opened at `url`. `segments` are
 * the nested route paths under the root (`['weldchat', '$channelId', '/']`),
 * so `useMatches` sees the route ids the real route tree has.
 */
async function renderInRouter(Skeleton: ComponentType, url = '/', segments: string[] = []) {
  const root = createRootRoute({ component: () => <Skeleton /> });
  const chain: AnyRoute[] = [];
  for (const path of segments) {
    const parent = chain.at(-1) ?? root;
    chain.push(createRoute({ getParentRoute: () => parent, path }));
  }
  const branch = chain.reduceRight<AnyRoute | undefined>(
    (child, route) => (child ? route.addChildren([child]) : route),
    undefined,
  );
  const routeTree = branch ? root.addChildren([branch]) : root;
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [url] }) });
  // The app renders every screen inside the language provider; the grid skeletons read their label from it.
  const view = render(
    <I18nProvider initialLanguage="en">
      <RouterProvider router={router} />
    </I18nProvider>,
  );
  await waitFor(() => expect(router.state.status).toBe('idle'));
  await waitFor(() => expect(view.container.firstChild).not.toBeNull());
  return view;
}

/** Each skeleton (named `…Skeleton`; `FlowFlush` is a layout helper the WeldFlow ones share). */
const skeletons = Object.entries(modules).flatMap(([file, exports]) =>
  Object.entries(exports)
    .filter((entry): entry is [string, ComponentType] => typeof entry[1] === 'function' && entry[0].endsWith('Skeleton'))
    .map(([name, Skeleton]) => [`${file.slice(2)} ${name}`, Skeleton] as const),
);

/** Where a skeleton announces loading: `ScreenSkeleton`'s output, or a grid skeleton's status. */
const ANNOUNCEMENTS = 'output, [role="status"]';

describe('screen skeletons', () => {
  it('finds the skeleton modules', () => {
    expect(Object.keys(modules).length).toBeGreaterThan(50);
    expect(skeletons.length).toBeGreaterThan(350);
  });

  it.each(skeletons)('%s draws placeholders, no text, and announces loading at most once', async (_name, Skeleton) => {
    const { container } = await renderInRouter(Skeleton);
    expect(container.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(container.querySelectorAll(ANNOUNCEMENTS).length).toBeLessThanOrEqual(1);
    expect(container.querySelectorAll('[aria-hidden="true"][data-slot="screen-skeleton"]').length).toBeLessThanOrEqual(1);

    const visible = container.cloneNode(true) as HTMLElement;
    for (const region of visible.querySelectorAll(ANNOUNCEMENTS)) region.remove();
    expect(visible.textContent).toBe('');
  });
});

/** The conversation list column of WeldChat's module skeleton. */
const chatList = (container: HTMLElement) => container.querySelector('.md\\:w-\\[420px\\]');

describe('ChatModuleSkeleton', () => {
  it('shows the conversation list on the chat home', async () => {
    const { container } = await renderInRouter(ChatModuleSkeleton, '/weldchat', ['weldchat', '/']);
    expect(chatList(container)?.classList.contains('flex')).toBe(true);
    expect(chatList(container)?.classList.contains('hidden')).toBe(false);
  });

  it('keeps the list beside an open conversation, hidden on mobile', async () => {
    const { container } = await renderInRouter(ChatModuleSkeleton, '/weldchat/ch_1', ['weldchat', '$channelId', '/']);
    expect(chatList(container)?.classList.contains('hidden')).toBe(true);
  });

  it('uses the default pending skeleton elsewhere', async () => {
    const { container } = await renderInRouter(ChatModuleSkeleton, '/weldchat/activity', ['weldchat', 'activity']);
    expect(chatList(container)).toBeNull();
  });
});

/** The list column of a `SplitViewSkeleton`. */
const splitList = (container: HTMLElement) => container.querySelector('[style*="--list-width"]');

describe('MailModuleSkeleton', () => {
  it('draws the mailbox under a mailbox route', async () => {
    const { container } = await renderInRouter(MailModuleSkeleton, '/weldmail/acc_1/inbox', [
      'weldmail',
      '$accountId',
      '$labelSlug',
    ]);
    expect(splitList(container)).not.toBeNull();
  });

  it('uses the default pending skeleton elsewhere', async () => {
    const { container } = await renderInRouter(MailModuleSkeleton, '/weldmail/subscriptions', [
      'weldmail',
      'subscriptions',
    ]);
    expect(splitList(container)).toBeNull();
  });
});

describe('SettingsChromeSkeleton', () => {
  it('lays the page skeleton out in the settings column of the opened path', async () => {
    const { container } = await renderInRouter(SettingsChromeSkeleton, '/settings/general', ['settings', 'general']);
    expect(container.querySelector('.max-w-\\[715px\\]')).not.toBeNull();
  });
});

describe('getContentWrapperClassName', () => {
  it.each([
    ['/settings/team/mem_1', 'flex-1 min-h-0'],
    ['/settings/integrations', 'flex-1 min-h-0'],
    ['/settings/integrations/slack', 'flex-1 min-h-0'],
    ['/settings/apps/phone-numbers/new-number', 'flex-1 min-h-0'],
    ['/settings/apps/welddesk', 'flex-1 min-h-0'],
    ['/settings/apps/welddesk/routing', 'flex-1 min-h-0'],
    ['/settings/apps/welddesk/email', 'flex-1 min-h-0'],
    ['/settings/entities/ent_1/invoice-templates', 'flex-1 min-h-0'],
    ['/settings/entities/ent_1/invoice-templates/tpl_1', 'flex-1 min-h-0'],
    ['/settings/roles/role_1', 'flex-1 min-h-0'],
  ])('gives %s the full width', (pathname, expected) => {
    expect(getContentWrapperClassName(pathname)).toBe(expected);
  });

  it('lets the plans page size itself', () => {
    expect(getContentWrapperClassName('/settings/plans')).not.toContain('max-w');
  });

  it('gives WeldMerge and the activity log wider columns', () => {
    expect(getContentWrapperClassName('/settings/apps/weldmerge')).toContain('max-w-5xl');
    expect(getContentWrapperClassName('/settings/activity')).toContain('max-w-6xl');
  });

  it('puts every other page in the standard column', () => {
    expect(getContentWrapperClassName('/settings/general')).toContain('max-w-[715px]');
  });
});
