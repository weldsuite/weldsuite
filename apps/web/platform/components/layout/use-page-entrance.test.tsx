import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageOf, usePageEntrance } from './use-page-entrance';

const router = vi.hoisted(() => ({ fullPath: '/weldcrm/people' }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouterState: ({ select }: { select: (state: unknown) => unknown }) => select({ matches: [{ fullPath: router.fullPath }] }),
}));

function Page() {
  const ref = usePageEntrance<HTMLDivElement>();
  return <div ref={ref} />;
}

describe('pageOf', () => {
  it('tells two sections of an app apart', () => {
    expect(pageOf('/weldcrm/people')).not.toBe(pageOf('/weldcrm/companies'));
  });

  it('counts opening an item beside its list as the same page', () => {
    expect(pageOf('/welddesk/inbox/$conversationId')).toBe(pageOf('/welddesk/inbox/'));
  });

  it('counts the tabs of one record as one page', () => {
    expect(pageOf('/weldflow/project/$projectId/tasks/')).toBe(pageOf('/weldflow/project/$projectId/pipeline/'));
  });

  it('reads a preview path as the page it previews', () => {
    expect(pageOf('/preview/weldflow/project/$projectId/tasks')).toBe(pageOf('/weldflow/project/$projectId/tasks'));
  });
});

describe('usePageEntrance', () => {
  const cancel = vi.fn();
  const animate = vi.fn(() => ({ cancel }));
  let reducedMotion = false;

  beforeEach(() => {
    router.fullPath = '/weldflow/project/$projectId/tasks';
    reducedMotion = false;
    animate.mockClear();
    cancel.mockClear();
    Element.prototype.animate = animate as unknown as Element['animate'];
    vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    // @ts-expect-error jsdom has no Web Animations: take the stub away again.
    delete Element.prototype.animate;
  });

  it('plays for a new page and not for a tab of the same record', () => {
    const { rerender } = render(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);

    router.fullPath = '/weldflow/project/$projectId/pipeline';
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);

    router.fullPath = '/weldcrm/people';
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('stays still when another conversation is opened in an inbox', () => {
    router.fullPath = '/welddesk/inbox/';
    const { rerender } = render(<Page />);
    router.fullPath = '/welddesk/inbox/$conversationId';
    rerender(<Page />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('does nothing for people who prefer reduced motion', () => {
    reducedMotion = true;
    render(<Page />);
    expect(animate).not.toHaveBeenCalled();
  });
});
