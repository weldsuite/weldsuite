import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Plus,
  Keyboard,
  ChevronRight,
  ClipboardType,
  PhoneOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useCall } from '@/contexts/call-context';
import { WeldCallGate } from '../components/weldcall-gate';
import { CallNewCallSkeleton } from '../skeletons';
import { getTranslations } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';
import { ActiveCallStage } from './active-call-stage';

type NewCallStrings = ReturnType<typeof getTranslations<'weldmeet'>>['weldcall']['newCall'];

/**
 * At the bottom of the page while the workspace has no phone number: the
 * dialer can't call out yet. One compact row (an icon, the title over one
 * short line, an outline button), so the hero and the dialer stay the page's
 * focus. Where numbers can't be bought or ported
 * (`phone-number-purchase`), it says so instead of sending people to set one up.
 */
function NoNumberNotice({ tn, onConfigure }: Readonly<{ tn: NewCallStrings; onConfigure: () => void }>) {
  const canGetNumber = isFeatureAvailable('phone-number-purchase');
  return (
    <div
      data-testid="weldcall-no-number"
      className="mx-6 mt-6 mb-8 flex w-[calc(100%-3rem)] max-w-md shrink-0 items-center gap-3 rounded-[20px] border border-border bg-card p-2.5"
    >
      {/* The tile, the text block and the button share the 10px inset; the tile is as tall as the two lines. */}
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-background">
        <PhoneOff className="size-4 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 space-y-0.5">
        <h2 className="text-[13px] font-medium leading-[18px]">{tn.noNumberTitle}</h2>
        <p className="text-xs leading-4 text-muted-foreground">
          {canGetNumber ? tn.noNumberDescription : tn.noNumberPurchaseUnavailable}
        </p>
      </div>
      {canGetNumber && (
        <Button variant="outline" size="sm" className="shrink-0 text-[13px]" onClick={onConfigure}>
          {tn.configureNumber}
        </Button>
      )}
    </div>
  );
}

function NewCallContent() {
  const navigate = useNavigate();
  const {
    isDialerOpen,
    setIsDialerOpen,
    setInitialDialerNumber,
    phoneNumbers,
    callState,
    callStreams,
    endCall,
    toggleMute,
    toggleHold,
    sendDigits,
  } = useCall();
  const [phoneNumber, setPhoneNumber] = useState('');
  const t = getTranslations('weldmeet');
  const tn = t.weldcall.newCall;

  const handleNewCall = () => {
    setInitialDialerNumber('');
    setIsDialerOpen(true);
  };

  const handleCallNumber = () => {
    if (!phoneNumber.trim()) return;
    setInitialDialerNumber(phoneNumber.trim());
    setIsDialerOpen(true);
  };

  const hasNumber = phoneNumbers.length > 0;
  // A live call takes over the page (the floating panel steps aside here)
  if (callState) {
    return (
      <div className="flex-1 min-h-0">
        <ActiveCallStage
          callState={callState}
          callStreams={callStreams}
          onToggleMute={toggleMute}
          onToggleHold={toggleHold}
          onEndCall={endCall}
          onSendDigit={sendDigits}
        />
      </div>
    );
  }

  return (
    // The dialer floats at the bottom right (340px and its margins): beside it, not under it, where there is room.
    <div
      className={cn(
        'flex flex-1 flex-col overflow-auto transition-[padding] duration-300 motion-reduce:transition-none',
        isDialerOpen && 'lg:pr-[372px]',
      )}
    >
      <div data-testid="weldcall-landing" className="flex flex-1 flex-col items-center">
        {/* Hero and dial row, centred a little above the middle; the no-number notice sits at the bottom. */}
        <div className="flex w-full flex-1 flex-col items-center justify-center pb-12">
          {/* Hero Section */}
          <div className="text-center max-w-2xl mx-auto px-6">
            <h1
              className="leading-tight font-sans text-[32px] md:text-[48px] text-[#171717] dark:text-foreground"
              style={{ fontWeight: 575, letterSpacing: '-0.02em' }}
            >
              {tn.heroTitle}
            </h1>
            <p
              className="leading-tight font-sans -mt-1 md:-mt-1.5 text-[32px] md:text-[48px] text-[#888888] dark:text-muted-foreground"
              style={{ fontWeight: 450, letterSpacing: '-0.02em' }}
            >
              {tn.heroSubtitle}
            </p>
            <p
              className="mt-3 md:mt-4 text-sm md:text-base text-[#666666] dark:text-muted-foreground"
              style={{
                fontWeight: 400,
                fontFamily:
                  'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              }}
            >
              {tn.heroDescription}
            </p>
          </div>

          {/* Action Row: wraps on a phone instead of running off the screen. */}
          <div className="flex flex-wrap items-center justify-center gap-3 mt-8 px-6 max-w-full">
            <Button size="lg" className="gap-2 rounded-lg" onClick={handleNewCall}>
              <Plus className="h-5 w-5" />
              {tn.newCall}
            </Button>

            <div className="relative group/input max-w-full">
              <Keyboard className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={tn.enterPhoneNumberPlaceholder}
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCallNumber()}
                className="pl-10 pr-10 w-64 max-w-full h-10 rounded-lg"
              />
              <Button
                size="icon"
                className={`absolute right-[5px] top-1/2 -translate-y-1/2 h-7 w-7 rounded-md transition-opacity duration-150 ${phoneNumber.trim() ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                onClick={handleCallNumber}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className={`absolute right-[5px] top-1/2 -translate-y-1/2 h-7 w-7 rounded-md transition-opacity duration-150 ${phoneNumber.trim() ? 'opacity-0 pointer-events-none' : 'opacity-0 group-hover/input:opacity-100'}`}
                onClick={async () => {
                  const text = await navigator.clipboard.readText();
                  if (text) setPhoneNumber(text);
                }}
              >
                <ClipboardType className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </div>

        {!hasNumber && (
          <NoNumberNotice
            tn={tn}
            onConfigure={() => navigate({ to: '/settings/apps/phone-numbers' })}
          />
        )}
      </div>
    </div>
  );
}

export default function NewCallPage() {
  return (
    <WeldCallGate fallback={<CallNewCallSkeleton />}>
      <NewCallContent />
    </WeldCallGate>
  );
}
