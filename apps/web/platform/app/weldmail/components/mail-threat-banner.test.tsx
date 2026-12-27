import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { mailSignalReasonSchema, type MailThreat } from '@weldsuite/app-api-client/schemas/mail-messages';
import { en } from '@weldsuite/i18n/locales/en';
import { MailThreatBanner } from './mail-threat-banner';

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});

const copy = en.mail.messageDetail;

describe('MailThreatBanner', () => {
  it('renders nothing without threats', () => {
    const { container } = render(<MailThreatBanner threats={null} />);
    expect(container).toBeEmptyDOMElement();
    render(<MailThreatBanner threats={[]} />);
    expect(screen.queryByTestId('mail-threat-banner')).toBeNull();
  });

  it('warns about a virus and a dangerous link, naming the file and the host', () => {
    const threats: MailThreat[] = [
      { kind: 'attachment', verdict: 'infected', fileName: 'invoice.exe', signature: 'Eicar-Signature' },
      { kind: 'link', verdict: 'malicious', url: 'https://evil.test/login', reason: 'threat_feed' },
    ];
    render(<MailThreatBanner threats={threats} />);
    expect(screen.getByText(copy.threatBannerDanger)).toBeInTheDocument();
    expect(
      screen.getByText(copy.threatBlockedFile.replace('{fileName}', 'invoice.exe').replace('{signature}', 'Eicar-Signature')),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.threatDangerousLink.replace('{host}', 'evil.test'))).toBeInTheDocument();
  });

  it('says a sender posing as a brand is probably phishing', () => {
    const threats: MailThreat[] = [
      { kind: 'sender', verdict: 'phishing', reason: 'brand_unauthenticated', name: 'American Express', domain: 'info.net' },
    ];
    render(<MailThreatBanner threats={threats} />);
    const banner = screen.getByTestId('mail-threat-banner');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(screen.getByText(copy.threatBannerPhishing)).toBeInTheDocument();
    expect(
      screen.getByText(copy.threatSenderBrandUnauthenticated.replace('{name}', 'American Express').replace('{domain}', 'info.net')),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.threatPhishingAdvice)).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('names the free mailbox a brand writes from', () => {
    const threats: MailThreat[] = [
      { kind: 'sender', verdict: 'phishing', reason: 'brand_free_mail', name: 'PayPal', domain: 'gmail.com' },
      { kind: 'link', verdict: 'malicious', url: 'https://evil.test/login', reason: 'threat_feed' },
    ];
    render(<MailThreatBanner threats={threats} />);
    expect(screen.getByText(copy.threatBannerPhishing)).toBeInTheDocument();
    expect(
      screen.getByText(copy.threatSenderBrandFreeMail.replace('{name}', 'PayPal').replace('{domain}', 'gmail.com')),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.threatDangerousLink.replace('{host}', 'evil.test'))).toBeInTheDocument();
  });

  it('only cautions when every link is merely suspicious', () => {
    const threats: MailThreat[] = [{ kind: 'link', verdict: 'suspicious', url: 'http://192.0.2.1/x', reason: 'ip_host' }];
    render(<MailThreatBanner threats={threats} />);
    expect(screen.getByText(copy.threatBannerWarning)).toBeInTheDocument();
    expect(screen.getByText(copy.threatSuspiciousLink.replace('{host}', '192.0.2.1'))).toBeInTheDocument();
    expect(screen.queryByText(copy.threatBannerDanger)).toBeNull();
  });

  it('warns about a colleague’s name on an outside address', () => {
    const threats: MailThreat[] = [
      { kind: 'signal', verdict: 'suspicious', reason: 'colleague_name', name: 'Anna de Vries', domain: 'gmail.com' },
    ];
    render(<MailThreatBanner threats={threats} />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText(copy.threatBannerSignals)).toBeInTheDocument();
    expect(
      screen.getByText(copy.threatSignals.colleague_name.replace('{name}', 'Anna de Vries').replace('{domain}', 'gmail.com')),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.threatPhishingAdvice)).toBeInTheDocument();
  });

  it('says a message with near certain signs is probably phishing', () => {
    render(
      <MailThreatBanner
        threats={[{ kind: 'signal', verdict: 'phishing', reason: 'lookalike_domain', domain: 'acrne.nl', ownDomain: 'acme.nl' }]}
      />,
    );
    expect(screen.getByText(copy.threatBannerPhishing)).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent(/acrne\.nl.*acme\.nl/);
  });

  it('only notes the first message from an address', () => {
    render(<MailThreatBanner threats={[{ kind: 'signal', verdict: 'suspicious', reason: 'first_contact', address: 'a@b.test' }]} />);
    expect(screen.getByRole('status')).toHaveTextContent(copy.threatBannerFirstContact);
    expect(screen.queryByText(copy.threatPhishingAdvice)).toBeNull();
  });

  it('leaves no placeholder open in any sign', () => {
    const fields = { name: 'N', domain: 'd.test', ownDomain: 'o.test', address: 'a@d.test', text: 't.test', host: 'h.test', fileName: 'f' };
    render(
      <MailThreatBanner
        threats={mailSignalReasonSchema.options.map((reason) => ({ kind: 'signal', verdict: 'suspicious', reason, ...fields }))}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(mailSignalReasonSchema.options.length);
    for (const item of items) expect(item.textContent).not.toMatch(/[{}]/);
  });
});
