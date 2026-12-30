import { describe, expect, it } from 'vitest';
import { isFullScreenWorkspacePath } from './full-screen-paths';

describe('isFullScreenWorkspacePath', () => {
  it('is true for the online store editor, with or without the workspace prefix', () => {
    expect(isFullScreenWorkspacePath('/weldcommerce/online-store/sfs_1/editor')).toBe(true);
    expect(isFullScreenWorkspacePath('/w/acme/weldcommerce/online-store/sfs_1/editor')).toBe(true);
  });

  it('is false for the other online store pages and the rest of the app', () => {
    expect(isFullScreenWorkspacePath('/weldcommerce/online-store')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldcommerce/online-store/sfs_1/pages')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldcommerce/online-store/sfs_1/editor/extra')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldcommerce')).toBe(false);
  });

  it("is true for a deck's slideshow and presenter view, with or without the workspace prefix", () => {
    expect(isFullScreenWorkspacePath('/weldslides/prs_1/present')).toBe(true);
    expect(isFullScreenWorkspacePath('/weldslides/prs_1/presenter')).toBe(true);
    expect(isFullScreenWorkspacePath('/w/acme/weldslides/prs_1/present')).toBe(true);
    expect(isFullScreenWorkspacePath('/w/acme/weldslides/prs_1/presenter/')).toBe(true);
  });

  it('is true for the panel next to a website in the desktop app', () => {
    expect(isFullScreenWorkspacePath('/browser-panel')).toBe(true);
    expect(isFullScreenWorkspacePath('/w/acme/browser-panel')).toBe(true);
    expect(isFullScreenWorkspacePath('/shared-tabs')).toBe(false);
  });

  it('is false for the other WeldSlides pages', () => {
    expect(isFullScreenWorkspacePath('/weldslides')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldslides/prs_1')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldslides/prs_1/shows/shw_1')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldslides/view/prs_1')).toBe(false);
    expect(isFullScreenWorkspacePath('/weldslides/prs_1/presentation')).toBe(false);
  });
});
