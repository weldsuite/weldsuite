/**
 * A WeldKnow page edited live (ADR KNOW-005): the page's Yjs document, kept in
 * sync with its room in collab-rooms by a `KnowConnection`, and who else is on
 * the page. Every edit reaches the others as it is made; the stored page
 * (`contentJson`) is still saved over REST by whoever made a change, for
 * search, versions and the public API.
 *
 * Without the collab-rooms service (`collab-rooms` in the deployment's
 * `unavailableFeatures`) the hook stays off and the page is edited over REST
 * alone, as before.
 */

import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { BlockNoteEditor, type PartialBlock } from '@blocknote/core';
import { blocksToYDoc } from '@blocknote/core/yjs';
import { isApiError } from '@weldsuite/api-client';
import {
  KnowConnection,
  SEED_ORIGIN,
  SessionRefused,
  type LiveStatus,
} from '@weldsuite/know-domain/client/know-connection';
import { FRAGMENT, type KnowPeer } from '@weldsuite/know-domain/protocol';
import { schema } from '@/components/block-editor/schema';
import { getAppApiUrl } from '@/lib/api/public-env';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import type { KnowledgePage, KnowledgePageSession } from '@/hooks/queries/use-knowledge-queries';

/** The page room's socket; the session ticket goes in `?ticket=`. */
export const KNOWLEDGE_CONNECT_PATH = '/api/knowledge/connect';

/** The stored page as the first document of an empty room. */
export function seedFromBlocks(blocks: readonly unknown[]): Uint8Array {
  const editor = BlockNoteEditor.create({ schema });
  // An empty page still needs one block to type in, as the editor would make it.
  const content = (blocks.length > 0 ? blocks : [{ type: 'paragraph' }]) as PartialBlock[];
  return Y.encodeStateAsUpdate(blocksToYDoc(editor as never, content as never, FRAGMENT));
}

export interface LivePageEvents {
  /**
   * The document has changes the stored page may lack, so save it soon: an
   * edit made in this tab, or a resync after being offline (which merged the
   * edits made here meanwhile with everyone else's).
   */
  onChange(): void;
  /** The page was replaced from outside (a version restore): drop what waits to be saved. */
  onReset(): void;
}

export interface LivePageState {
  /** The connection the editor binds to; it is shown once `synced`. */
  connection: KnowConnection;
  status: LiveStatus;
  /** In sync with the room at least once: the live editor can be shown. */
  synced: boolean;
  /** What the room lets this person do (the page's lock and their role decide). */
  canEdit: boolean;
  /** This person's cursor colour. */
  color: string;
  /** Everyone else on the page, one entry per open tab. */
  peers: KnowPeer[];
  /** Live editing can't happen for this page now: it shows read-only. */
  failed: boolean;
}

/**
 * The page's live state, or `null` when the page is edited over REST: the
 * deployment has no live editing, or `enabled` is false (the page is not
 * loaded yet).
 */
export function useLivePage(pageId: string, enabled: boolean, events: LivePageEvents): LivePageState | null {
  const { getClient } = useAppApiClient();
  const live = enabled && isFeatureAvailable('collab-rooms');
  const getClientRef = useRef(getClient);
  getClientRef.current = getClient;
  const eventsRef = useRef(events);
  eventsRef.current = events;
  // A reset throws the document away: a new connection, and a new editor on it.
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState<LivePageState | null>(null);

  useEffect(() => {
    if (!live) {
      setState(null);
      return;
    }
    let color = '';
    let wasSynced = false;
    const connection: KnowConnection = new KnowConnection({
      openSession: async () => {
        const client = await getClientRef.current();
        try {
          const { data } = await client.post<{ data: KnowledgePageSession }>(`/knowledge/pages/${pageId}/session`, {});
          color = data.color;
          const origin = getAppApiUrl().replace(/^http/, 'ws');
          return `${origin}${KNOWLEDGE_CONNECT_PATH}?ticket=${encodeURIComponent(data.ticket)}`;
        } catch (error) {
          // Deleted, or no longer shared with this person: asking again won't help.
          if (isApiError(error) && (error.status === 403 || error.status === 404)) throw new SessionRefused('gone');
          throw error;
        }
      },
      seed: async () => {
        // The stored page as it is now, not as this tab loaded it: a restore may have replaced it.
        const client = await getClientRef.current();
        const { data } = await client.get<{ data: KnowledgePage }>(`/knowledge/pages/${pageId}`);
        return seedFromBlocks(data.contentJson ?? []);
      },
      events: {
        onStatus: (status) => {
          if (status === 'live' && wasSynced && connection.canEdit) eventsRef.current.onChange();
          wasSynced = connection.synced;
          setState((current) =>
            current && current.connection === connection
              ? { ...current, status, synced: connection.synced, canEdit: connection.canEdit, color }
              : current,
          );
        },
        onPeers: (peers) => {
          setState((current) => (current && current.connection === connection ? { ...current, peers } : current));
        },
        onReset: () => {
          eventsRef.current.onReset();
          setGeneration((n) => n + 1);
        },
        onRefused: () => {
          setState((current) => (current && current.connection === connection ? { ...current, failed: true } : current));
        },
      },
    });
    // Edits made in this tab, not the room's updates nor the seed.
    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin === connection || origin === SEED_ORIGIN) return;
      if (connection.synced && connection.canEdit) eventsRef.current.onChange();
    };
    connection.doc.on('update', onUpdate);
    setState({
      connection,
      status: connection.status,
      synced: false,
      canEdit: false,
      color: '',
      peers: [],
      failed: false,
    });
    connection.start();
    return () => {
      connection.doc.off('update', onUpdate);
      connection.close();
    };
  }, [live, pageId, generation]);

  return live ? state : null;
}
