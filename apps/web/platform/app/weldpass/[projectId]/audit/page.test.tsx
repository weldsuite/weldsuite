import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { WeldPassAuditEvent } from '@weldsuite/app-api-client/domains/weldpass';
import WeldPassAuditPage from './page';

const state = vi.hoisted(() => ({ events: [] as unknown[], members: undefined as unknown }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ projectId: 'wpj_1' }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({}) }));
vi.mock('@/hooks/queries/use-weldpass-queries', () => ({
  useWeldPassAudit: () => ({ data: state.events, isLoading: false, error: null }),
}));
vi.mock('@/hooks/queries/use-team-queries', () => ({ useAllTeamMembers: () => ({ data: state.members }) }));
vi.mock('@/components/object-panel', () => ({ useObjectPanelNavigationReporter: () => () => undefined }));
vi.mock('../components/project-page', () => ({ ProjectPage: ({ children }: { children: ReactNode }) => <>{children}</> }));

const event = (over: Partial<WeldPassAuditEvent> = {}): WeldPassAuditEvent => ({
  id: 'aud_1',
  environmentId: null,
  secretId: null,
  actorId: 'usr_ada',
  action: 'secret.updated',
  targetKey: 'DATABASE_URL',
  metadata: {},
  ip: null,
  createdAt: '2026-12-01T10:00:00Z',
  ...over,
});

describe('WeldPass audit log', () => {
  beforeEach(() => {
    state.events = [event()];
    state.members = [{ userId: 'usr_ada', name: 'Ada Lovelace' }];
  });

  it('names the secret and the person', () => {
    render(<WeldPassAuditPage />);
    expect(screen.getByText('DATABASE_URL')).toBeTruthy();
    expect(screen.getAllByText('Ada Lovelace').length).toBeGreaterThan(0);
  });

  it('calls somebody who left a former member, never their id', () => {
    state.events = [event({ actorId: 'usr_gone' })];
    render(<WeldPassAuditPage />);
    expect(screen.getAllByText(en.flowApprovals.common.unknownMember).length).toBeGreaterThan(0);
    expect(screen.queryByText('usr_gone')).toBeNull();
  });

  it('calls nobody a former member before the list of members is there', () => {
    state.members = undefined;
    render(<WeldPassAuditPage />);
    expect(screen.queryByText(en.flowApprovals.common.unknownMember)).toBeNull();
  });
});
