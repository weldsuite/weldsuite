import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { SCROLLBAR_CSS, styleScrollbars } from './web-scrollbar';

function pages({ systemWidth = 15, closed = false } = {}) {
  const insertCSS = vi.fn(async () => 'key');
  const website = { insertCSS, isDestroyed: () => closed } as unknown as WebContents;
  const titlebar = { executeJavaScript: vi.fn(async () => systemWidth) } as unknown as WebContents;
  return { website, titlebar, insertCSS };
}

describe('the scrollbars of a website', () => {
  it("are styled as the user's, so a site's own style wins", async () => {
    const { website, titlebar, insertCSS } = pages();
    await styleScrollbars(website, titlebar);
    expect(insertCSS).toHaveBeenCalledWith(SCROLLBAR_CSS, { cssOrigin: 'user' });
    // Either one would switch off what the site does with its own.
    expect(SCROLLBAR_CSS).not.toMatch(/scrollbar-(color|width)/);
  });

  it("stay the system's where those float over the page", async () => {
    const { website, titlebar, insertCSS } = pages({ systemWidth: 0 });
    await styleScrollbars(website, titlebar);
    expect(insertCSS).not.toHaveBeenCalled();
  });

  it('are left alone when the page is gone', async () => {
    const { website, titlebar, insertCSS } = pages({ closed: true });
    await styleScrollbars(website, titlebar);
    expect(insertCSS).not.toHaveBeenCalled();
    vi.mocked(titlebar.executeJavaScript).mockRejectedValue(new Error('destroyed'));
    await expect(styleScrollbars(website, titlebar)).resolves.toBeUndefined();
  });
});
