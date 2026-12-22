import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => ({ setBreadcrumbs: vi.fn() }) }));
vi.mock('@/components/weldagent-wrapper', () => ({ useWeldAgentSafe: () => null }));
vi.mock('@/contexts/floating-video-context', () => ({ useFloatingVideo: () => ({}) }));
vi.mock('@/contexts/floating-call-context', () => ({ useFloatingCall: () => ({}) }));

import { MeetingIntelligence } from './meeting-intelligence';

afterEach(cleanup);

const call = { id: 'call_1', subject: 'Call', date: '2026-12-01T10:00:00.000Z' };
const onDelete = async () => ({ success: true });
const menuKey = 'common.actions.openMenu';

async function openDelete(menuItem: string, labels?: { menuItem: string; title: string; description: string }) {
  const user = userEvent.setup();
  render(<MeetingIntelligence call={call} mediaType="none" onDelete={onDelete} deleteLabels={labels} />);
  await user.click(screen.getByRole('button', { name: menuKey }));
  await user.click(screen.getByRole('menuitem', { name: menuItem }));
  return screen.getByRole('dialog').textContent;
}

describe('MeetingIntelligence delete wording', () => {
  it('uses the labels the page passes', async () => {
    const dialog = await openDelete('Delete call', { menuItem: 'Delete call', title: 'Delete this call', description: 'Gone for good.' });
    expect(dialog).toContain('Delete this call');
    expect(dialog).toContain('Gone for good.');
  });

  it('words it for a meeting otherwise', async () => {
    const dialog = await openDelete('sweep.weldcrm.meetingIntelligenceHeader.deleteMeeting');
    expect(dialog).toContain('sweep.weldcrm.meetingIntelligence.deleteMeetingTitle');
    expect(dialog).toContain('sweep.weldcrm.meetingIntelligence.deleteMeetingDescription');
  });
});
