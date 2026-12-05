import { useState } from 'react';
import { Presentation as PresentationIcon } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { SearchInput } from '@weldsuite/ui/components/search-input';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { usePresentationPicker } from '@/hooks/queries/use-presentation-show-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import type { MeetingPresentation } from './use-meeting-presentation';

interface Props {
  presentation: MeetingPresentation;
  /** The call's session, so the show belongs to this meeting. */
  sessionId: string | null;
}

/** "Present a deck" in the call's header: a picker of the decks the person can open, then the show starts for everyone in the call. */
export function PresentDeckControl({ presentation, sessionId }: Readonly<Props>) {
  const { t } = useI18n();
  const m = t.weldslidesPresent.meeting;
  const allowed = useCan('presentations:read');
  const [open, setOpen] = useState(false);

  if (presentation.current) {
    return presentation.isPresenter ? (
      <Button size="sm" variant="secondary" onClick={() => presentation.setViewing(!presentation.viewing)}>
        <PresentationIcon className="size-4" />
        {m.presenting}
      </Button>
    ) : (
      <Button size="sm" variant="secondary" onClick={() => presentation.setViewing(true)}>
        <PresentationIcon className="size-4" />
        {m.showPresentation}
      </Button>
    );
  }
  if (!allowed) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <PresentationIcon className="size-4" />
        {m.present}
      </Button>
      {open ? <DeckPicker presentation={presentation} sessionId={sessionId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DeckPicker({ presentation, sessionId, onClose }: Readonly<Props & { onClose: () => void }>) {
  const { t } = useI18n();
  const m = t.weldslidesPresent.meeting;
  const [search, setSearch] = useState('');
  const [startingId, setStartingId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const decks = usePresentationPicker(search);
  const { presentations } = useAppApi();

  const present = async (presentationId: string) => {
    setStartingId(presentationId);
    setFailed(false);
    try {
      const { data: show } = await presentations.startShow(presentationId, { kind: 'meeting', meetingSessionId: sessionId ?? undefined });
      presentation.announce({ showId: show.id, presentationId });
      onClose();
    } catch {
      setFailed(true);
      setStartingId(null);
    }
  };

  const list = decks.data ?? [];
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{m.pickTitle}</DialogTitle>
          <DialogDescription>{m.pickDescription}</DialogDescription>
        </DialogHeader>
        <SearchInput className="w-full" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={m.search} aria-label={m.searchLabel} />
        <ErrorBanner error={failed ? m.startFailed : decks.isError ? m.loadFailed : null} />
        <div className="max-h-72 overflow-y-auto" aria-busy={decks.isLoading}>
          {decks.isLoading ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : list.length === 0 ? (
            <EmptyState icon={PresentationIcon} title={search.trim() ? m.noMatch : m.empty} />
          ) : (
            <ul className="flex flex-col gap-1">
              {list.map((deck) => (
                <li key={deck.id}>
                  <Button variant="ghost" className="h-auto w-full justify-between gap-3 py-2 text-left" disabled={startingId !== null} onClick={() => void present(deck.id)}>
                    <span className="truncate">{deck.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{startingId === deck.id ? m.starting : m.start}</span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
