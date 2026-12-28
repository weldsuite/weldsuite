import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({ params: '', push: vi.fn(), domains: { abandonCheckout: vi.fn() } }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: env.push }),
  useSearchParams: () => new URLSearchParams(env.params),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ domains: env.domains }) }));

import DomainPurchaseCancelPage from './page';

const tc = en.host.purchaseCancel;

describe('DomainPurchaseCancelPage', () => {
  beforeEach(() => {
    env.push.mockReset();
    env.domains.abandonCheckout.mockReset().mockResolvedValue({});
  });

  it('names the registration, gives it up and leads on', () => {
    env.params = 'registration_id=reg_1';
    render(<DomainPurchaseCancelPage />);
    expect(screen.getByText(tc.registrationId.replace('{id}', 'reg_1'))).toBeInTheDocument();
    expect(env.domains.abandonCheckout).toHaveBeenCalledWith({ registrationIds: ['reg_1'] });
    fireEvent.click(screen.getByRole('button', { name: tc.goToDomains }));
    expect(env.push).toHaveBeenLastCalledWith('/weldhost/domains');
    fireEvent.click(screen.getByRole('button', { name: tc.tryAgain }));
    expect(env.push).toHaveBeenLastCalledWith('/weldhost/domains/register');
  });

  it('shows no registration when there is none', () => {
    env.params = '';
    render(<DomainPurchaseCancelPage />);
    expect(screen.getByRole('heading', { name: tc.title })).toBeInTheDocument();
    expect(screen.queryByText(/reg_/)).not.toBeInTheDocument();
    expect(env.domains.abandonCheckout).not.toHaveBeenCalled();
  });
});
