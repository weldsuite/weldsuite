import { lazy, Suspense, type ReactNode } from 'react';
import { CallProvider } from '@/contexts/call-context';
import { ComposeProvider } from '@/contexts/compose-context';
import { PinnedNoteProvider } from '@/contexts/pinned-note-context';
import { isModuleOffered } from '@/lib/edition';

const FloatingComposePanel = lazy(() =>
  import('@/app/weldmail/components/floating-compose-panel').then((m) => ({ default: m.FloatingComposePanel })),
);
const GlobalPinnedNote = lazy(() =>
  import('@/components/weldcrm/notes/global-pinned-note').then((m) => ({ default: m.GlobalPinnedNote })),
);
const GlobalCallPanel = lazy(() =>
  import('@/components/weldcrm/calls/global-call-panel').then((m) => ({ default: m.GlobalCallPanel })),
);

/**
 * What a record panel expects around it: writing a mail, pinning a note,
 * calling. The app shell gives it that, and this page is outside the shell.
 */
export function RecordPanelProviders({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ComposeProvider>
      <PinnedNoteProvider>
        <CallProvider>
          {children}
          <Suspense fallback={null}>
            {isModuleOffered('mail') && <FloatingComposePanel canExpand={false} />}
            <GlobalPinnedNote />
            <GlobalCallPanel />
          </Suspense>
        </CallProvider>
      </PinnedNoteProvider>
    </ComposeProvider>
  );
}
