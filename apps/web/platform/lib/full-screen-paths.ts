/**
 * Workspace pages that are full-screen tools: the app shell renders them
 * without its sidebar and global overlays, but still behind the post-trial
 * paywall (`components/app-shell-client.tsx`). They bring their own top bar.
 */

import { stripWorkspacePrefix } from '@/lib/workspace-url';

const FULL_SCREEN_WORKSPACE_PATHS: readonly RegExp[] = [
  // The online store editor (WeldCommerce).
  /^\/weldcommerce\/online-store\/[^/]+\/editor\/?$/,
  // A deck's slideshow and presenter view (WeldSlides): each opens in its own
  // window and covers it, so the app rail must not sit on top of the slides.
  /^\/weldslides\/[^/]+\/(?:present|presenter)\/?$/,
  // The panel next to a website in the desktop app: 380 px beside the page.
  /^\/browser-panel\/?$/,
];

export function isFullScreenWorkspacePath(pathname: string): boolean {
  const path = stripWorkspacePrefix(pathname);
  return FULL_SCREEN_WORKSPACE_PATHS.some((pattern) => pattern.test(path));
}
