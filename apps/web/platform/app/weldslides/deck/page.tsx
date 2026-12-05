import { useParams } from '@tanstack/react-router';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { LiveDeck } from './live-deck';
import { LocalDeck } from './local-deck';

/** One deck: co-edited through its room in a workspace, kept in the browser in the preview. */
export default function DeckPage() {
  // Not strict: the same page serves /weldslides/$presentationId and its /preview mirror.
  const { presentationId = '' } = useParams({ strict: false });
  const preview = usePreviewMode();
  return preview ? <LocalDeck key={presentationId} deckId={presentationId} /> : <LiveDeck key={presentationId} deckId={presentationId} />;
}
