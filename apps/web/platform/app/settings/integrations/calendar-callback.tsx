import * as React from 'react';
import { useRouter } from '@/lib/router';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useProviderCallback } from '@/hooks/queries/use-integration-queries';
import { connectErrorMessage } from './connect-error';

interface CalendarCallbackProps {
  provider: 'google_calendar' | 'microsoft_calendar';
  /** The settings page to go back to; the provider returns to `<page>/callback`. */
  page: string;
  copy: { connecting: string; invalidCallback: string; success: string; failed: string };
}

/** Where a calendar's sign-in returns to: it finishes the connection. */
export function CalendarCallback({ provider, page, copy: ts }: Readonly<CalendarCallbackProps>) {
  const router = useRouter();
  const callbackMutation = useProviderCallback();
  const processed = React.useRef(false);

  React.useEffect(() => {
    if (processed.current) return;
    processed.current = true;

    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');

    if (!code || !state) {
      toast.error(ts.invalidCallback);
      router.push(page);
      return;
    }

    const redirectUri = `${window.location.origin}${page}/callback`;

    void (async () => {
      try {
        await callbackMutation.mutateAsync({ provider, code, state, redirectUri });
        toast.success(ts.success);
        router.push(page);
      } catch (err) {
        console.error('[Calendar callback] Error:', err);
        toast.error(connectErrorMessage(err, ts.failed));
        router.push(page);
      }
    })();
  }, [callbackMutation, page, provider, router, ts.failed, ts.invalidCallback, ts.success]);

  return (
    <div className="w-full flex items-center justify-center h-full min-h-[calc(100vh-8rem)] pb-[60px]">
      <div className="flex items-center gap-3">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{ts.connecting}</p>
      </div>
    </div>
  );
}
