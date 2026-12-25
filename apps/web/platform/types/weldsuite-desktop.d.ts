export interface DesktopSource {
  id: string;
  name: string;
  displayId: string;
  thumbnailDataUrl: string;
  appIconDataUrl: string | null;
}

export interface DesktopSettings {
  autoLaunch: boolean;
  startMinimized: boolean;
  closeToTray: boolean;
  notificationsEnabled: boolean;
  hardwareAcceleration: boolean;
}

export interface SettingsApi {
  get(): Promise<DesktopSettings>;
  set(partial: Partial<DesktopSettings>): Promise<{ settings: DesktopSettings; restartRequired: Array<keyof DesktopSettings> }>;
  defaults(): Promise<DesktopSettings>;
}

/** The page the browser shows once it is back from the provider, in the app's language. */
export interface OidcSignInPageText {
  lang: string;
  successTitle: string;
  successBody: string;
  failureTitle: string;
  failureBody: string;
}

/** How one sign-in through the system browser ended. */
export type OidcSignInOutcome =
  | { status: 'callback'; callbackUrl: string }
  | { status: 'cancelled' }
  | { status: 'timeout' }
  | { status: 'failed'; reason: 'invalid_request' | 'unknown_sign_in' | 'browser' | 'listener' };

/**
 * Sign-in on the OIDC editions through the system browser and a loopback
 * redirect (RFC 8252, apps/desktop/docs/auth-handoff.md). The page builds the
 * authorization request and redeems the code; the shell only listens on
 * 127.0.0.1 and opens the browser. Answers the app's own origin only.
 */
export interface OidcSignInApi {
  /** Open a one-shot listener; its `redirectUri` goes into the authorization request. */
  start(): Promise<{ id: string; redirectUri: string }>;
  /** Open the authorization request in the system browser and wait for it to come back. */
  authorize(opts: { id: string; url: string; page?: OidcSignInPageText }): Promise<OidcSignInOutcome>;
  /** Stop waiting; `authorize` then resolves as cancelled. */
  cancel(id: string): Promise<boolean>;
}

/** What a page tells the shell about itself, for its tab and the title bar. */
export interface DesktopTabInfo {
  /** The app the page belongs to (`weldcrm`); null on a page of no app. */
  app: string | null;
  /** The app's icon as a PNG data URL, about 32 px. Left out while it isn't known yet. */
  icon?: string | null;
  /** Width of the app rail at the left in CSS pixels; 0 when the page has none. */
  railWidth: number;
  /** Apps with something unread: their tabs get a dot. */
  unreadApps: string[];
  /** The page a new tab opens. */
  newTabUrl: string;
}

export interface DesktopClosedTab {
  title: string;
  icon: string | null;
  url: string;
}

/**
 * The tabs in the title bar (0.6.0 and later). Each tab is a document of its
 * own; a page calls `update` once it's up and whenever any of it changes.
 * Until it does, the title bar shows back, forward and reload itself.
 */
export interface DesktopTabsApi {
  update(info: DesktopTabInfo): void;
  /** Open one of the platform's own pages in a new tab. */
  open(url: string, opts?: { background?: boolean }): Promise<boolean>;
  /** This page's own tab. */
  getState(): Promise<{ pinned: boolean }>;
  onState(listener: (state: { pinned: boolean }) => void): () => void;
  /** Most recent first. */
  recentlyClosed(): Promise<DesktopClosedTab[]>;
  /** Reopen one of `recentlyClosed()` by its place in the list, in place of this tab. */
  reopenClosed(index: number): Promise<boolean>;
  /** The pinned tabs a new install starts with; the shell takes them once. */
  pinDefaults(tabs: Array<{ url: string; title: string; icon: string | null; app: string }>): Promise<boolean>;
  /** The shell asks the page to go to a path in the app ("Home"). */
  onNavigate(listener: (path: string) => void): () => void;
}

/**
 * The bridge the desktop shell's preload exposes. The platform is served live
 * to every installed shell, including ones that predate newer methods, so any
 * method added after the first shell release (0.1.0) is optional here and MUST
 * be feature-detected. Calling a missing one throws inside a root-level effect
 * and leaves the whole app on the "Something went wrong" screen.
 */
export interface WeldsuiteDesktopApi {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
  /** `windowsStore`: installed from the Microsoft Store (shells 0.4.0 and later). */
  getAppInfo(): Promise<{ platform: NodeJS.Platform; version: string; appUrl: string; deepLinkScheme: string; windowsStore?: boolean }>;
  getDesktopSources(opts?: {
    types?: Array<'screen' | 'window'>;
    thumbnailSize?: { width: number; height: number };
  }): Promise<DesktopSource[]>;
  setBadgeCount(count: number): Promise<boolean>;
  showNotification(opts: {
    title: string;
    body?: string;
    silent?: boolean;
    actionUrl?: string;
  }): Promise<boolean>;
  flashFrame(flag: boolean): Promise<void>;
  openExternal(url: string): Promise<boolean>;
  /** Not in shells older than 0.3.0; feature-detect (`desktopBrowserSignIn` in `lib/desktop-auth.ts`). */
  oidcSignIn?: OidcSignInApi;
  reloadApp(): Promise<boolean>;
  /**
   * Open the shell's "Change server…" window, where the person picks the
   * server (WeldSuite EU, or a self-hosted one). Not in shells older than
   * 0.3.0; feature-detect.
   */
  openServerSettings?(): Promise<boolean>;
  relaunch(): Promise<boolean>;
  settings: SettingsApi;
  /** Not in shells older than 0.6.0; feature-detect (`desktopChrome` in `lib/desktop-chrome.ts`). */
  tabs?: DesktopTabsApi;
  onDeepLink(listener: (url: string) => void): () => void;
  /** Not in shells older than 0.2.0; feature-detect. */
  onNotificationClick?(listener: (payload: { actionUrl?: string }) => void): () => void;
  /**
   * Register the screen-share source picker.
   *
   * The shell calls `handler` when the page requests display media on a
   * platform with no OS picker (Windows, older macOS, X11), and waits for it
   * to resolve with the id of the chosen source — or `null` to cancel, which
   * makes `getDisplayMedia` reject.
   *
   * While no handler is registered the shell denies screen-share requests
   * outright, so this must stay mounted for the life of the session.
   * `<DesktopSourcePicker />` in the root route does that.
   *
   * Not in shells older than 0.2.0; feature-detect.
   */
  onSelectSource?(handler: (sources: DesktopSource[]) => Promise<string | null> | string | null): () => void;
}

declare global {
  interface Window {
    weldsuiteDesktop?: WeldsuiteDesktopApi;
  }
}

export {};
