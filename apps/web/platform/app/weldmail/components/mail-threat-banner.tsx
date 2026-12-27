import type { MailThreat } from '@weldsuite/app-api-client/schemas/mail-messages';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ShieldAlert } from 'lucide-react';
import { useI18n } from '@/lib/i18n/provider';
import { summarizeThreats, type SignalThreat, type ThreatSummary } from '../lib/mail-threats';

type Copy = ReturnType<typeof useI18n>['t']['mail']['messageDetail'];

function bannerTitle({ severity, phishing, signals }: ThreatSummary, copy: Copy): string {
  if (phishing || signals.some((signal) => signal.verdict === 'phishing')) return copy.threatBannerPhishing;
  if (severity === 'danger') return copy.threatBannerDanger;
  if (severity === 'info') return copy.threatBannerFirstContact;
  return signals.length > 0 ? copy.threatBannerSignals : copy.threatBannerWarning;
}

function signalText(signal: SignalThreat, copy: Copy): string {
  const values: Record<string, string | undefined> = { ...signal };
  // One pass, so a sender's own "{name}" is never filled in again.
  return copy.threatSignals[signal.reason].replace(/\{(\w+)\}/g, (_, field: string) => values[field] ?? '');
}

/**
 * Shown above a received message whose `threats` is not empty: danger when
 * it is probably phishing, a file is infected or a link is known-malicious, a
 * warning when there are only suspicious links or signs, and a note on the
 * first mail from an address (the strict protection only).
 */
export function MailThreatBanner({ threats, className }: Readonly<{
  threats: readonly MailThreat[] | null | undefined;
  className?: string;
}>) {
  const { t } = useI18n();
  const summary = summarizeThreats(threats);
  if (!summary) return null;

  const copy = t.mail.messageDetail;
  const { phishing, signals, severity } = summary;
  const isNote = severity === 'info';
  const hasList = summary.files.length > 0 || summary.links.length > 0 || signals.length > 0;
  return (
    <InfoBanner
      variant={severity}
      title={bannerTitle(summary, copy)}
      icon={phishing || (signals.length > 0 && !isNote) ? ShieldAlert : undefined}
      className={className}
      data-testid="mail-threat-banner"
    >
      {phishing && (
        <p className="break-words">
          {(phishing.reason === 'brand_free_mail' ? copy.threatSenderBrandFreeMail : copy.threatSenderBrandUnauthenticated)
            .replace('{name}', phishing.name)
            .replace('{domain}', phishing.domain)}
        </p>
      )}
      {hasList && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
          {signals.map((signal) => {
            const text = signalText(signal, copy);
            return (
              <li key={text} className="break-words">
                {text}
              </li>
            );
          })}
          {summary.files.map((file) => (
            <li key={`${file.fileName}|${file.signature}`} className="break-all">
              {copy.threatBlockedFile.replace('{fileName}', file.fileName).replace('{signature}', file.signature)}
            </li>
          ))}
          {summary.links.map((link) => (
            <li key={`${link.verdict}|${link.host}`} className="break-all">
              {(link.verdict === 'malicious' ? copy.threatDangerousLink : copy.threatSuspiciousLink).replace(
                '{host}',
                link.host,
              )}
            </li>
          ))}
        </ul>
      )}
      {(phishing || signals.length > 0) && !isNote && <p className="mt-1">{copy.threatPhishingAdvice}</p>}
    </InfoBanner>
  );
}
