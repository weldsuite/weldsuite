import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { english, fill, plural } from '@/lib/i18n';
import { PortalApiError } from '@/lib/portal-client';
import { CodeForm } from './code-form';
import { PortalProvider } from './portal-context';

const t = english;

const portalJson = vi.fn();
vi.mock('@/lib/portal-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/portal-client')>()),
  portalJson: (...args: unknown[]) => portalJson(...args),
}));

function inPortal(node: React.ReactNode) {
  return render(
    <PortalProvider value={{ locale: 'en', t, pendingLocale: null, brandColor: null, brandForeground: null }}>{node}</PortalProvider>,
  );
}

function enter(code: string) {
  fireEvent.change(screen.getByLabelText(t.code.label), { target: { value: code } });
  fireEvent.submit(screen.getByLabelText(t.code.label).closest('form')!);
}

afterEach(() => {
  cleanup();
  portalJson.mockReset();
});

describe('CodeForm', () => {
  it('names the address the code went to', () => {
    inPortal(<CodeForm token="t" method="email_code" emailHint="j***@example.com" onAnswer={vi.fn()} />);
    expect(screen.getByText(fill(t.code.emailBody, { hint: 'j***@example.com' }))).toBeTruthy();
  });

  it('says the code went to the email address when there is no hint', () => {
    inPortal(<CodeForm token="t" method="email_code" emailHint={null} onAnswer={vi.fn()} />);
    expect(screen.getByText(t.code.emailBodyNoHint)).toBeTruthy();
  });

  it('asks for the access code the sender shared', () => {
    inPortal(<CodeForm token="t" method="access_code" emailHint={null} onAnswer={vi.fn()} />);
    expect(screen.getByText(t.code.accessBody)).toBeTruthy();
  });

  it('says how many attempts are left after a wrong code', async () => {
    portalJson.mockRejectedValue(new PortalApiError(400, 'INVALID_CODE', 'wrong', { attemptsLeft: 2 }));
    inPortal(<CodeForm token="t" method="access_code" emailHint={null} onAnswer={vi.fn()} />);
    enter('123456');
    expect(await screen.findByText(plural(t.code.wrongCodeAttemptsLeft, 2, 'en'))).toBeTruthy();
  });

  it('says only that the code is wrong when the count is unknown', async () => {
    portalJson.mockRejectedValue(new PortalApiError(400, 'INVALID_CODE', 'wrong', null));
    inPortal(<CodeForm token="t" method="access_code" emailHint={null} onAnswer={vi.fn()} />);
    enter('123456');
    expect(await screen.findByText(t.code.wrongCode)).toBeTruthy();
  });
});
