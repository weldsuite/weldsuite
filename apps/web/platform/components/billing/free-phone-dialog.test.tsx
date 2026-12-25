import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ sendCode: vi.fn() }));

vi.mock('@/hooks/queries/use-billing-queries', () => ({
  useSendFreeCode: () => ({ mutateAsync: mocks.sendCode, isPending: false }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { countryToStart, FreePhoneDialog } from './free-phone-dialog';

const COUNTRIES = ['NL', 'BE'];

function renderDialog() {
  const onConfirm = vi.fn().mockResolvedValue(undefined);
  const { unmount } = render(
    <FreePhoneDialog open onOpenChange={vi.fn()} countries={COUNTRIES} starting={false} onConfirm={onConfirm} />,
  );
  return { onConfirm, unmount };
}

async function askForCode() {
  await userEvent.type(screen.getByLabelText('Mobile number'), '06 12345678');
  await userEvent.click(screen.getByRole('button', { name: 'Text me a code' }));
}

describe('FreePhoneDialog', () => {
  beforeEach(() => {
    mocks.sendCode.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'credentials');
  });

  it('starts at the country of the browser when codes go there', () => {
    expect(countryToStart(COUNTRIES, ['en', 'nl-BE'])).toBe('BE');
    expect(countryToStart(COUNTRIES, ['en-GB'])).toBe('NL');
    expect(countryToStart([], ['en-GB'])).toBe('');
  });

  it('stays at the number and says why when no code could be sent', async () => {
    mocks.sendCode.mockRejectedValueOnce(new Error('Too many codes were sent. Try again tomorrow.'));
    renderDialog();
    await askForCode();
    expect(await screen.findByText(/Too many codes were sent/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mobile number')).toBeInvalid();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
  });

  it('goes back to the number to use another one', async () => {
    renderDialog();
    await askForCode();
    await userEvent.click(await screen.findByRole('button', { name: 'Use another number' }));
    expect(screen.getByLabelText('Mobile number')).toHaveValue('06 12345678');
  });

  it('confirms with the code the browser read from the message, and stops listening after', async () => {
    const get = vi.fn().mockResolvedValue({ code: '654321' });
    vi.stubGlobal('OTPCredential', class {});
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get } });
    const { onConfirm, unmount } = renderDialog();
    expect(get).not.toHaveBeenCalled();
    await askForCode();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('654321'));
    expect(screen.getByLabelText('Code')).toHaveValue('654321');
    const { signal } = get.mock.calls[0][0] as { signal: AbortSignal };
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it('leaves the code to be typed when the browser cannot read it', async () => {
    vi.stubGlobal('OTPCredential', class {});
    const get = vi.fn().mockRejectedValue(new DOMException('stopped', 'AbortError'));
    Object.defineProperty(navigator, 'credentials', { configurable: true, value: { get } });
    const { onConfirm } = renderDialog();
    await askForCode();
    await userEvent.type(await screen.findByLabelText('Code'), '123456{Enter}');
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith('123456');
  });
});
