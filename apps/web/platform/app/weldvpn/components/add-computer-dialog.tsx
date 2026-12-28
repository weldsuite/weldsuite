import { useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Download } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { useI18n } from '@/lib/i18n/provider';
import { SYSTEMS, WINDOWS_DOWNLOAD, startCommand, thisSystem, type System } from '../lib/downloads';

function Step({ number, title, children }: Readonly<{ number: number; title: string; children: ReactNode }>) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium" aria-hidden>
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm font-medium">{title}</p>
        <div className="space-y-1 text-sm text-muted-foreground">{children}</div>
      </div>
    </li>
  );
}

/** How to connect a computer: the person's own, or the gateway of `office`. */
export function AddComputerDialog({ office, onClose }: Readonly<{ office?: string; onClose: () => void }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.add;
  // A gateway is best on Linux.
  const [system, setSystem] = useState<System>(() => (office ? 'linux' : thisSystem()));
  const named = (text: string) => text.replace('{office}', office ?? '');
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{office ? named(texts.gatewayTitle) : texts.title}</DialogTitle>
          <DialogDescription>{office ? texts.gatewayDescription : texts.description}</DialogDescription>
        </DialogHeader>
        {office && <InfoBanner variant="tip">{texts.linuxBest}</InfoBanner>}
        <ol className="space-y-5">
          <Step number={1} title={texts.system}>
            <SegmentedControl options={SYSTEMS.map((value) => ({ value, label: texts[value] }))} value={system} onChange={setSystem} ariaLabel={texts.system} />
          </Step>
          <Step number={2} title={texts.get}>
            {system === 'windows' ? (
              <>
                <Button asChild variant="outline" size="sm">
                  <a href={WINDOWS_DOWNLOAD} download>
                    <Download aria-hidden />
                    {texts.downloadWindows}
                  </a>
                </Button>
                <p>{texts.openWindows}</p>
              </>
            ) : (
              <>
                <p>{texts.command}</p>
                <div className="flex items-start gap-2 rounded-md bg-muted p-3">
                  <code className="min-w-0 flex-1 break-all text-xs text-foreground">{startCommand(system)}</code>
                  <CopyButton value={startCommand(system)} label={texts.copy} copiedLabel={texts.copied} failedLabel={texts.copyFailed} />
                </div>
              </>
            )}
          </Step>
          <Step number={3} title={texts.confirm}>
            <p>{office ? named(texts.confirmGateway) : texts.confirmText}</p>
          </Step>
        </ol>
        <DialogFooter>
          <Button asChild variant="outline">
            <Link to="/weldvpn/connect" onClick={onClose}>
              {texts.haveCode}
            </Link>
          </Button>
          <Button onClick={onClose}>{texts.close}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
