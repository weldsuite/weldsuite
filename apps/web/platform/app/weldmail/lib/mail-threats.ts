/**
 * Reads a message's `threats` (EU and self-hosted editions) into what the
 * threat banner shows. A message with a sender posing as a brand, an infected
 * attachment or a malicious link was moved to Spam by the server; one with
 * only suspicious links stays where it is.
 */

import type { MailThreat } from '@weldsuite/app-api-client/schemas/mail-messages';
import { parseHttpUrl } from './link-protection';

export type ThreatSeverity = 'danger' | 'warning';

type SenderThreat = Extract<MailThreat, { kind: 'sender' }>;

export interface ThreatSummary {
  severity: ThreatSeverity;
  /** A sender posing as a brand: the message is probably phishing. */
  phishing: Pick<SenderThreat, 'reason' | 'name' | 'domain'> | null;
  /** Blocked files, once per attachment. */
  files: { fileName: string; signature: string }[];
  /** Flagged link hosts, once per host and verdict, dangerous ones first. */
  links: { host: string; verdict: 'malicious' | 'suspicious' }[];
}

/** The host to show for a link; the raw text when it does not parse. */
export function linkHost(url: string): string {
  return parseHttpUrl(url)?.host ?? url.slice(0, 80);
}

/** The first sender posing as a brand, or null. */
function senderPhishing(threats: readonly MailThreat[]): ThreatSummary['phishing'] {
  const sender = threats.find((threat): threat is SenderThreat => threat.kind === 'sender');
  return sender ? { reason: sender.reason, name: sender.name, domain: sender.domain } : null;
}

/** Blocked files, once per attachment. */
function blockedFiles(threats: readonly MailThreat[]): ThreatSummary['files'] {
  const files: ThreatSummary['files'] = [];
  const seen = new Set<string>();
  for (const threat of threats) {
    if (threat.kind !== 'attachment') continue;
    const key = threat.attachmentId ?? `${threat.fileName}|${threat.signature}`;
    if (seen.has(key)) continue;
    seen.add(key);
    files.push({ fileName: threat.fileName, signature: threat.signature });
  }
  return files;
}

/** Flagged link hosts, once per host and verdict, dangerous ones first. */
function flaggedLinks(threats: readonly MailThreat[]): ThreatSummary['links'] {
  const links: ThreatSummary['links'] = [];
  const seen = new Set<string>();
  for (const threat of threats) {
    if (threat.kind !== 'link' || typeof threat.url !== 'string') continue;
    const host = linkHost(threat.url);
    const key = `${threat.verdict}|${host}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ host, verdict: threat.verdict });
  }
  return links.sort((a, b) => Number(b.verdict === 'malicious') - Number(a.verdict === 'malicious'));
}

/**
 * The banner's content, or null when the message has no threats it knows. A
 * kind this bundle doesn't know yet (from a newer server) is skipped.
 */
export function summarizeThreats(threats: readonly MailThreat[] | null | undefined): ThreatSummary | null {
  if (!threats || threats.length === 0) return null;

  const phishing = senderPhishing(threats);
  const files = blockedFiles(threats);
  const links = flaggedLinks(threats);
  if (!phishing && files.length === 0 && links.length === 0) return null;

  const dangerous = phishing !== null || files.length > 0 || links.some((link) => link.verdict === 'malicious');
  return { severity: dangerous ? 'danger' : 'warning', phishing, files, links };
}
