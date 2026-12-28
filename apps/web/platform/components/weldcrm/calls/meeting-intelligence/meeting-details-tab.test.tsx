import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a> }));

import { MeetingDetailsTab } from './meeting-details-tab';
import type { MeetingIntelligenceCall } from './types';

function setup(call: Partial<MeetingIntelligenceCall>) {
  render(
    <I18nProvider initialLanguage="en">
      <MeetingDetailsTab call={{ id: 'mtg_1', subject: 'Standup', date: '2026-10-05T10:00:00', ...call }} />
    </I18nProvider>,
  );
}

describe('MeetingDetailsTab, when it is', () => {
  it('shows the start alone without a planned end', () => {
    setup({});
    expect(screen.getByText('Monday, October 5, 2026')).toBeInTheDocument();
    expect(screen.getByText('10:00 AM')).toBeInTheDocument();
  });

  it('shows from when to when', () => {
    setup({ endDate: '2026-10-05T10:45:00' });
    expect(screen.getByText('10:00 AM – 10:45 AM')).toBeInTheDocument();
  });

  it('names the day of an end on another day', () => {
    setup({ endDate: '2026-10-06T01:00:00' });
    expect(screen.getByText('10:00 AM – Oct 6, 1:00 AM')).toBeInTheDocument();
  });
});

describe('MeetingDetailsTab, the description', () => {
  it('links the addresses in it', () => {
    setup({ description: 'Agenda:\nhttps://example.com/agenda' });
    expect(screen.getByRole('link', { name: 'https://example.com/agenda' })).toHaveAttribute('target', '_blank');
  });
});
