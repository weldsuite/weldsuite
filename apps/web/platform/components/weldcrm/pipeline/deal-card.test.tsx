import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: { count: number }) =>
    params ? `${key.split('.').at(-1)} ${params.count}` : key.split('.').at(-1),
}));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));

import { DealCard } from './deal-card';

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY - 1000).toISOString();

afterEach(cleanup);

describe('DealCard time in stage', () => {
  it.each([
    [0, 'timeInStageUnderDay'],
    [1, 'timeInStageOneDay'],
    [12, 'timeInStageDays 12'],
  ])('says how long after %i days', (days, label) => {
    render(<DealCard id="d1" title="Deal" value={1} inStageSince={ago(days)} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('says nothing for a stage that does not track it', () => {
    render(<DealCard id="d1" title="Deal" value={1} />);
    expect(screen.queryByText(/timeInStage/)).not.toBeInTheDocument();
  });
});
