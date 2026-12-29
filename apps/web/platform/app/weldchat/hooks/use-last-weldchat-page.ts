import { useEffect, useRef } from 'react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useQueryClient } from '@tanstack/react-query';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { usePathname } from '@/lib/router';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import {
  preferencesKey,
  useUpdateWeldchatLastPath,
  useUserPreferences,
  type UserPreferences,
} from '@/hooks/queries/use-settings-queries';
import { useChannel, useDmByUser } from '@/hooks/queries/use-weldchat-queries';
import { parseLastWeldChatPage } from '../lib/last-page';

/**
 * Remember the WeldChat page the user is on, so opening WeldChat again from the
 * app rail (or anything else that links to `/weldchat`) reopens it. Writes only
 * when the page changes, never in the unauthenticated preview mirror.
 */
export function useRememberWeldChatPage(enabled: boolean) {
  const pathname = usePathname();
  const inPreview = usePreviewMode() !== null;
  const queryClient = useQueryClient();
  const { mutate: saveLastPath } = useUpdateWeldchatLastPath();
  // Last path handled here, so a failed write (which rolls the cache back)
  // can't turn into a retry loop.
  const handled = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || inPreview) return;
    const page = parseLastWeldChatPage(pathname);
    // A DM link by person is on its way to the conversation's own address.
    if (!page || page.kind === 'dm' || page.path === handled.current) return;
    handled.current = page.path;
    const stored = queryClient.getQueryData<UserPreferences>(preferencesKey)?.uiPreferences?.weldchatLastPath;
    if (stored !== page.path) saveLastPath(page.path);
  }, [enabled, inPreview, pathname, queryClient, saveLastPath]);
}

/**
 * Where `/weldchat` should land: the remembered page while it still exists for
 * this user, `null` when there is none (the caller opens the default channel),
 * `undefined` while that is being checked. A channel or DM is checked against
 * the server, not the persisted cache, so a deleted channel or one the user
 * lost access to falls back instead of opening a "not found" page.
 */
export function useLastWeldChatPage(): string | null | undefined {
  const { data: preferences, isLoading } = useUserPreferences();
  const page = parseLastWeldChatPage(preferences?.uiPreferences?.weldchatLastPath);
  const channel = useChannel(page?.kind === 'channel' ? page.channelId : '', { fresh: true });
  const dm = useDmByUser(page?.kind === 'dm' ? page.userId : '', { fresh: true });

  if (isLoading) return undefined;
  if (!page) return null;
  if (page.kind === 'page') return page.path;
  const check = page.kind === 'channel' ? channel : dm;
  if (!check.isFetchedAfterMount || check.isFetching) return undefined;
  return check.isSuccess ? page.path : null;
}

/**
 * The conversation last open in each workspace during this visit, for the
 * sidebar's "Chats": `/weldchat` reopens the last WeldChat page of any kind
 * (Activity, Directories, …), but Chats must open a conversation.
 */
const lastConversationAtom = atom<Readonly<Record<string, string>>>({});

/** Keeps `lastConversationAtom` current; mounted once, in the WeldChat layout. */
export function useRememberLastConversation() {
  const pathname = usePathname();
  const workspaceId = useWorkspaceId();
  const setLast = useSetAtom(lastConversationAtom);

  useEffect(() => {
    const page = parseLastWeldChatPage(pathname);
    if (!workspaceId || !page || page.kind !== 'channel') return;
    setLast((prev) => (prev[workspaceId] === page.path ? prev : { ...prev, [workspaceId]: page.path }));
  }, [pathname, workspaceId, setLast]);
}

/**
 * Where the sidebar's "Chats" goes: the conversation last open here, else the
 * remembered page when it is a conversation, else `fallback` (the newest
 * conversation), else `/weldchat`.
 */
export function useLastConversationHref(fallback: string | undefined): string {
  const workspaceId = useWorkspaceId();
  const last = useAtomValue(lastConversationAtom);
  const { data: preferences } = useUserPreferences();
  const remembered = parseLastWeldChatPage(preferences?.uiPreferences?.weldchatLastPath);
  if (workspaceId && last[workspaceId]) return last[workspaceId];
  if (remembered && remembered.kind !== 'page') return remembered.path;
  return fallback ?? '/weldchat';
}
