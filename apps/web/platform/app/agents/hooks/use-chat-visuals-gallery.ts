import { useFeatureFlagStatus } from '@/hooks/queries/use-feature-flags-queries';

/**
 * Whether the chat visuals gallery (`/agents/visuals`) is on here: always in
 * local development, elsewhere what its flag says (`undefined` while it loads).
 */
export function useChatVisualsGallery(): boolean | undefined {
  const flag = useFeatureFlagStatus('chat-visuals-gallery');
  return import.meta.env.DEV ? true : flag;
}
