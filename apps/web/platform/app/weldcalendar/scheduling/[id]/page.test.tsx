/**
 * Booking page details: a booking link another active page uses is refused by
 * the server and shown on the link field (TASK-450).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastMock }));

const navigate = vi.hoisted(() => vi.fn());
const blocker = vi.hoisted(() => ({ proceed: vi.fn(), reset: vi.fn(), status: 'idle' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate,
  useBlocker: () => blocker,
}));
const params = vi.hoisted(() => ({ id: 'bpg_1' }));
vi.mock('@/lib/router', () => ({ useParams: () => params }));
vi.mock('@/lib/auth', () => ({
  useUser: () => ({ user: { fullName: 'Ada' } }),
  useOrganization: () => ({ organization: { slug: 'acme' } }),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: { common: { legal: { termsAndPrivacyNotice: '' } } } }),
}));
vi.mock('@/lib/i18n/trans', () => ({ Trans: () => null }));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));

const createPage = vi.hoisted(() => vi.fn());
const updatePage = vi.hoisted(() => vi.fn());
const stored = vi.hoisted(() => ({
  data: { data: { id: 'bpg_1', name: 'Intro call', slug: 'intro-call', duration: 30 } },
  isLoading: false,
}));
vi.mock('@/hooks/queries/use-calendar-queries', () => ({
  useBookingPage: () => stored,
  useCreateBookingPage: () => ({ mutateAsync: createPage, isPending: false }),
  useUpdateBookingPage: () => ({ mutateAsync: updatePage, isPending: false }),
}));

import BookingPageDetailPage from './page';

const TAKEN = 'Another active booking page already uses this link';
const taken = () => new ApiError('taken', 409, { error: { code: 'SLUG_TAKEN' } });
const linkField = () => screen.getByRole('textbox', { name: 'Booking link' });

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  params.id = 'bpg_1';
  blocker.status = 'idle';
});

describe('BookingPageDetailPage booking link', () => {
  it('shows a refused link on the field until it is changed', async () => {
    updatePage.mockRejectedValue(taken());
    render(<BookingPageDetailPage />);
    fireEvent.change(linkField(), { target: { value: 'demo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.getByText(TAKEN)).toBeInTheDocument());
    expect(linkField()).toHaveAttribute('aria-invalid', 'true');
    expect(linkField()).toHaveFocus();
    expect(toastMock.error).toHaveBeenCalledWith(TAKEN);
    expect(navigate).not.toHaveBeenCalled();

    fireEvent.change(linkField(), { target: { value: 'demo-2' } });
    expect(screen.queryByText(TAKEN)).not.toBeInTheDocument();
  });

  it('saves a free link', async () => {
    updatePage.mockResolvedValue({ data: { id: 'bpg_1' } });
    render(<BookingPageDetailPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(screen.queryByText(TAKEN)).not.toBeInTheDocument();
  });

  it('shows a refused link when creating a draft', async () => {
    params.id = '__draft__';
    sessionStorage.setItem('booking-new-draft', JSON.stringify({ name: 'Intro', slug: 'intro' }));
    createPage.mockRejectedValue(taken());
    render(<BookingPageDetailPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.getByText(TAKEN)).toBeInTheDocument());
    expect(navigate).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('booking-new-draft')).not.toBeNull();
  });

  it('closes the leave dialog so the refused link can be changed', async () => {
    params.id = '__draft__';
    blocker.status = 'blocked';
    sessionStorage.setItem('booking-new-draft', JSON.stringify({ name: 'Intro', slug: 'intro' }));
    createPage.mockRejectedValue(taken());
    render(<BookingPageDetailPage />);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(blocker.reset).toHaveBeenCalled());
    expect(blocker.proceed).not.toHaveBeenCalled();
  });
});
