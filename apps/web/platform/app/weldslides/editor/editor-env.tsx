import { createContext, useContext, useSyncExternalStore } from 'react';
import type { SourceResolver } from '../files';

/** What the editor needs from the deck around it: where media come from and go to. */
export interface EditorEnv {
  resolver: SourceResolver;
  /** Stores a picture or clip in WeldDrive and gives its source (`drive:<id>`); null where decks have no WeldDrive (the preview). */
  uploadMedia: ((file: File) => Promise<string | null>) | null;
  /** The deck's id in the workspace (versions, comments, AI, publishing); null in the preview. */
  deckId: string | null;
  /** WeldDrive's file picker is not offered in the preview. */
  preview: boolean;
}

export const EditorEnvContext = createContext<EditorEnv | null>(null);

export function useEditorEnv(): EditorEnv {
  const env = useContext(EditorEnvContext);
  if (!env) throw new Error('EditorEnvContext is missing');
  return env;
}

/** A source resolver that re-renders its component when a WeldDrive file has loaded. */
export function useResolveSrc(): (src: string) => string | null {
  const { resolver } = useEditorEnv();
  useSyncExternalStore(resolver.subscribe, resolver.getVersion);
  return resolver.resolve;
}
