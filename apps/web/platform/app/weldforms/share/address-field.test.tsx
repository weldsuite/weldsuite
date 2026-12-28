import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  config: { data: { available: true } as { available: boolean } | undefined },
  domains: { data: [] as unknown[] | undefined },
  setPath: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: locale, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({
  useFormDomainsConfig: () => m.config,
  useFormDomains: () => m.domains,
  useSetFormPath: () => ({ mutateAsync: m.setPath, isPending: false }),
  formDomainErrorCode: (err: unknown) => (err as { code?: string }).code ?? null,
}));

import { AddressField } from './address-field';

const ts = en.weldformsResults.share.link;
const form = (over: Partial<FormDetail> = {}, publish = true) => ({ id: 'form_1', path: null, permissions: { publish }, ...over }) as unknown as FormDetail;

describe('AddressField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.config = { data: { available: true } };
    m.domains = { data: [{ hostname: 'forms.acme.com', isPrimary: true, status: 'active' }] };
    m.setPath.mockResolvedValue({});
  });

  const box = () => screen.getByLabelText<HTMLInputElement>(ts.address);
  const save = () => screen.getByRole('button', { name: en.common.actions.save });

  it('shows nothing on an install without custom domains', () => {
    m.config = { data: { available: false } };
    const { container } = render(<AddressField form={form()} />);
    expect(container.innerHTML).toBe('');
  });

  it('says where to connect a domain until one is live and primary', () => {
    m.domains = { data: [{ hostname: 'forms.acme.com', isPrimary: false, status: 'pending' }] };
    render(<AddressField form={form()} />);
    expect(screen.getByRole('link', { name: ts.connectDomain }).getAttribute('href')).toBe('/settings/apps/weldforms');
    expect(screen.queryByLabelText(ts.address)).toBeNull();
  });

  it('saves a tidied address behind the domain', async () => {
    render(<AddressField form={form()} />);
    expect(screen.getByText('forms.acme.com/')).toBeTruthy();
    expect(save()).toBeDisabled();
    await userEvent.type(box(), ' Contact-Us ');
    await userEvent.click(save());
    await waitFor(() => expect(m.setPath).toHaveBeenCalledWith({ path: 'contact-us' }));
    expect(m.toastSuccess).toHaveBeenCalledWith(ts.addressSaved);
  });

  it('clears the address', async () => {
    render(<AddressField form={form({ path: 'contact' })} />);
    await userEvent.clear(box());
    await userEvent.click(save());
    await waitFor(() => expect(m.setPath).toHaveBeenCalledWith({ path: null }));
  });

  it('explains an address that cannot be used, on the field itself', async () => {
    render(<AddressField form={form()} />);
    await userEvent.type(box(), 'a/b');
    await userEvent.click(save());
    expect(await screen.findByText(ts.addressInvalid)).toBeTruthy();
    expect(m.setPath).not.toHaveBeenCalled();
    expect(box()).toHaveAttribute('aria-invalid', 'true');
    expect(box()).toHaveAccessibleDescription(expect.stringContaining(ts.addressInvalid));
  });

  it.each([
    ['PATH_TAKEN', ts.addressTaken],
    ['PATH_RESERVED', ts.addressReserved],
  ])('shows %s under the field', async (code, message) => {
    m.setPath.mockRejectedValue({ code });
    render(<AddressField form={form()} />);
    await userEvent.type(box(), 'contact');
    await userEvent.click(save());
    expect(await screen.findByText(message)).toBeTruthy();
    expect(m.toastError).not.toHaveBeenCalled();
  });

  it('is read-only for someone who may not publish the form', () => {
    render(<AddressField form={form({ path: 'contact' }, false)} />);
    expect(box().value).toBe('contact');
    expect(box()).toBeDisabled();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
